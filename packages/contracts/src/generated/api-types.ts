/**
 * GENERATED FILE - do not edit. Source: packages/contracts/openapi/openapi.json
 * (built from the Zod contracts). Regenerate with: pnpm --filter @salesforce/contracts run openapi
 */

export interface paths {
    "/customers/{code}/price-version": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Price table version chosen for a customer and the versions available (PRICEVER-1)
         * @description Manager and administrator only (403 for any other profile; a customer outside the scope is 404). Options are the versions of the customer table already in force, labelled by validity date, newest first. `selection: null` = "Vigente".
         */
        get: operations["getCustomerPriceVersion"];
        /**
         * Choose (or clear) the price table version of a customer until a date (PRICEVER-1, audited)
         * @description Manager and administrator only. Force database only: nothing is written to the ERP. `versionId` and `validUntil` both set, or both null to go back to "Vigente". 400 when the version is not of the customer table, is not in force yet, or the date is in the past (Brasilia); 409 when `expectedVersion` is stale.
         */
        put: operations["updateCustomerPriceVersion"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/price-exceptions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Customers in scope with an active price version choice, for the offline app (PRICEVER-1)
         * @description Only customers inside the caller scope with a choice that has not expired. The device fetches the prices of each version below and stops using them after `validUntilAt`; the server revalidates on submit.
         */
        get: operations["listPriceExceptions"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/price-exceptions/{versionId}/prices": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List prices of a version chosen for a customer in scope (PRICEVER-1)
         * @description Only a version that an active choice of a customer inside the caller scope points to (else the same 404). Same products and rule as the table prices: mobility-visible, sellable and priced above zero in that version; list price only.
         */
        get: operations["getPriceExceptionPrices"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/customers/{code}/share-links": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Links of a customer with their state (SHARE-1)
         * @description Newest first. Never carries the token (only its hash is stored).
         */
        get: operations["listCustomerShareLinks"];
        put?: never;
        /**
         * Generate a one-use order link for a customer (SHARE-1)
         * @description Seller (own portfolio), manager and administrator (team). The token is returned once, never again. 409 conflict at 10 active links for the customer; 404 for a customer outside the scope.
         */
        post: operations["createCustomerShareLink"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/customers/{code}/share-links/usual": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Generate a one-use order link whose cart opens with the customer usual items
         * @description Same rules as createCustomerShareLink; the link stores only the flag, the cart is computed when the customer opens the page. 409 conflict at 10 active links, and 409 (reason no_usual_items) when the customer has fewer than 2 orders or no product repeats in at least 2 of the last 3.
         */
        post: operations["createCustomerUsualShareLink"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/customers/{code}/usual-items": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Whether the customer has the history for usual items (at least 2 orders)
         * @description Same scope as the share link routes: 404 for a customer outside the scope. Carries no product or quantity. 429 rate_limited past 120 requests per minute per account.
         */
        get: operations["getCustomerUsualItems"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/share-links/{id}/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Revoke a link (SHARE-1)
         * @description Idempotent. A link outside the actor scope is 404.
         */
        post: operations["revokeShareLink"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/public/share/{token}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Public: customer page data by token (SHARE-1)
         * @description PUBLIC, authorised by the token alone; no cookie, no server code. Unknown, expired, revoked or used links answer the same 404 (same body). 429 has no body. `Cache-Control: no-store`, `X-Robots-Tag: noindex`.
         */
        get: operations["getPublicShareLink"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/public/order-preview/{token}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Public: PDF of an order not yet confirmed, by token
         * @description PUBLIC, authorised by the token alone. Unknown or expired links, an owner who lost access and an order that no longer exists answer the same 404. PDF built from the current order; `Cache-Control: no-store`, `X-Robots-Tag: noindex`.
         */
        get: operations["getPublicOrderPreview"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/public/tracking/{code}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Public: order tracking by tracking code
         * @description PUBLIC, authorised by the tracking code alone; no cookie, no server code. An unknown or malformed code, and an order with no stage yet, answer the same 404 (same body). 429 has no body. `Cache-Control: no-store`, `X-Robots-Tag: noindex`. No price, address, tax id, contact or item description in the answer.
         */
        get: operations["getPublicTracking"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/public/share/{token}/products/{code}/image": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Public: product image scoped to the token (SHARE-1)
         * @description PUBLIC. Serves only an image of a product that link customer can buy; anything else (and any bad token) is the same 404. 429 has no body.
         */
        get: operations["getPublicShareProductImage"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/public/share/{token}/order": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Public: send the customer order (SHARE-1)
         * @description PUBLIC. One send per link: the link is marked used and the order created in one transaction; repeating the send answers the same 200 without a second order. Price always comes from the server; any invalid item refuses the whole send (400 validation_failed, details.issues path items[n]). Invalid/expired/revoked/unknown token: the same 404. 429 has no body.
         */
        post: operations["submitPublicShareOrder"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/health": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Liveness
         * @description The process is up. Does not check the database or the integration.
         */
        get: operations["getHealth"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/ready": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Readiness
         * @description Database, migration level and integration summary. A degraded integration does not make the API not ready.
         */
        get: operations["getReady"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/auth/login": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Sign in
         * @description Sets the HttpOnly session cookie. The response body carries no token.
         */
        post: operations["login"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/auth/logout": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Sign out */
        post: operations["logout"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/me/photo": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * The caller's own profile photo (binary)
         * @description Authenticated only, own photo only. 404 when there is none. Always a square WebP of at most 512 px. The ETag is the photo version (the same value as photoVersion in the session); send it in If-None-Match to get 304. Cache-Control is private; nosniff.
         */
        get: operations["getProfilePhoto"];
        /**
         * Set or replace the caller's own profile photo
         * @description Own photo only (there is no way to name another account). Body: the image base64-encoded (jpeg, png or webp, up to 5 MiB decoded) with its declared content type and an optional crop rectangle in pixels (after EXIF orientation). The server checks the magic bytes against the declared type, refuses animated or oversized (> 32 megapixels) images, crops to a centre square, downsizes to at most 512 px and re-encodes as WebP without any metadata (EXIF, location). 400 validation_failed (details.issues: photo_type_not_allowed, photo_content_mismatch, photo_too_large, photo_unreadable, photo_crop_invalid, photo_too_small); 429 rate_limited when changed again within 5 seconds; 503 service_unavailable when photo storage is not configured or unreachable. 200 returns the new version. Not mirrored to the ERP.
         */
        put: operations["putProfilePhoto"];
        post?: never;
        /**
         * Remove the caller's own profile photo
         * @description Idempotent: 204 whether or not a photo existed. Audited when one was removed.
         */
        delete: operations["deleteProfilePhoto"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/auth/session": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Current session
         * @description Always 200: `authenticated` tells whether a valid session exists.
         */
        get: operations["getSession"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/configuration": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Installation configuration summary and integration state
         * @description Client-safe snapshot summary, sync states, gateway mode. Never contains secrets.
         */
        get: operations["getConfiguration"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/discount-limits/mine": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * The caller's own seller discount rules (offline sync)
         * @description Only the rules of the seller linked to the caller; a manager or admin has none. Never another seller's rules.
         */
        get: operations["getMyDiscountLimits"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/discount-limits": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Discount limits per authority level (W-39, admin only)
         * @description The three inclusive limits (seller, manager, director = absolute ceiling) in force, flagged provisional until the admin confirms them.
         */
        get: operations["getDiscountLimits"];
        /**
         * Replace the discount limits (W-39, admin only, audited)
         * @description Stores a new immutable configuration snapshot. Ascending (seller <= manager <= director), inclusive, 0 to 99.99. Optimistic on expectedRevision.
         */
        put: operations["updateDiscountLimits"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/force-config": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Force configuration: days without sync and default price table (admin and manager) */
        get: operations["getForceSettings"];
        /**
         * Replace the Force configuration (admin and manager, audited)
         * @description The default price table must exist in the ERP price-table mirror (400 otherwise).
         */
        put: operations["updateForceSettings"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/force-config/commission-outside-sellers": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Sellers whose commission is calculated outside the Force (admin and manager) */
        get: operations["getCommissionOutsideSellers"];
        /** Replace the whole list of sellers with commission outside the Force (admin and manager, audited) */
        put: operations["updateCommissionOutsideSellers"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/seller-discount-rules": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Per-seller discount rules, optionally of one seller (admin and manager) */
        get: operations["listSellerDiscountRules"];
        put?: never;
        /**
         * Create a per-seller discount rule (admin and manager, audited)
         * @description 409 when the same (seller, target kind, target) already has a rule; 400 for an unknown seller or an invalid target.
         */
        post: operations["createSellerDiscountRule"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/seller-discount-rules/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Change the percent of a per-seller discount rule (admin and manager, audited) */
        put: operations["updateSellerDiscountRule"];
        post?: never;
        /** Delete a per-seller discount rule (admin and manager, audited) */
        delete: operations["deleteSellerDiscountRule"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/app-config": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** App parameters of the Force configuration (days without sync, default price table) */
        get: operations["getAppConfig"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/minimum-order/mine": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * The minimum order rules that apply to the caller (offline sync)
         * @description The seller reads only its own rule (or the default one); a manager or admin has no seller rule.
         */
        get: operations["getMyMinimumOrder"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/minimum-order": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Minimum order rules and the negotiation minimum action (admin and manager) */
        get: operations["getMinimumOrderSettings"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/minimum-order/negotiation-action": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Block or warn below the negotiation minimum (admin and manager, audited) */
        put: operations["updateMinimumOrderAction"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/minimum-order/rules": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Create a minimum order rule (admin and manager, audited)
         * @description 409 when the seller (0 = all) already has a rule; 400 for an unknown seller.
         */
        post: operations["createMinimumOrderRule"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/minimum-order/rules/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Change a minimum order rule (admin and manager, audited) */
        put: operations["updateMinimumOrderRule"];
        post?: never;
        /** Delete a minimum order rule (admin and manager, audited) */
        delete: operations["deleteMinimumOrderRule"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/server-code/check": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Validates the X-Server-Code header (204 when accepted)
         * @description Public of any session, protected by the global server-code guard: a missing or wrong code is a bodiless 401 before this handler runs.
         */
        get: operations["checkServerCode"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/order-entry/configuration": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Minimal configuration slice for the order-entry screen
         * @description Only the fields order-editor needs (general.enabled, sales.negotiationTypes/defaultNegotiationTypeCode/orderBehavior, products.productWithoutPrice.orderable). Never the admin-only /configuration payload.
         */
        get: operations["getOrderEntryConfiguration"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/dashboard": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Dashboard KPIs within the actor scope */
        get: operations["getDashboard"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/goals": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Monthly goal, realized and positivation within the actor scope */
        get: operations["getGoals"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/management/month": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Management panel: goal and sales of the month per representative (manager only) */
        get: operations["getManagementMonth"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/management/sellers/{sellerCode}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Management panel: one representative (manager only) */
        get: operations["getManagementSeller"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/management/month.xlsx": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Management panel: the month table as XLSX (manager only, audited) */
        get: operations["exportManagementMonth"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/management/customers": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Management panel: customer portfolio (manager only) */
        get: operations["getManagementCustomers"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/management/customers.xlsx": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Management panel: customer portfolio as XLSX (manager only, audited) */
        get: operations["exportManagementCustomers"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/management/outlook": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Management panel: where the month should close and days from order to invoice (manager only) */
        get: operations["getManagementOutlook"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/management/overdue": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Management panel: customers past their own buying interval (manager only) */
        get: operations["getManagementOverdue"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/management/regions/evolution": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Management panel: one state month by month and day by day (manager only) */
        get: operations["getManagementRegionEvolution"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/owner-view/access": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Whether the caller may see the owner view, and the choice about its 7h summary */
        get: operations["getOwnerViewAccess"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/owner-view": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Owner view (only people granted by an administrator) */
        get: operations["getOwnerView"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/owner-view/digest": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Turn the own 7h summary on or off */
        put: operations["setOwnerDigest"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/owner-view/accounts": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** People and whether each may see the owner view (administrator only) */
        get: operations["listOwnerViewAccounts"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/owner-view/accounts/{accountId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Grant or remove the owner view of one person (administrator only, audited) */
        put: operations["setOwnerViewAccess"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/owner-view/recipients": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Replace the list of addresses that only receive the 7h summary by e-mail (who may release the owner view, audited) */
        put: operations["setOwnerViewRecipients"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/management/days-off": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Days without work (manager only) */
        get: operations["getDaysOff"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/management/days-off/{day}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Register or clear a day without work (manager only, audited) */
        put: operations["setDayOff"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/management/regions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Management panel: sales by state, city and neighbourhood (manager only) */
        get: operations["getManagementRegions"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/management/regions.xlsx": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Management panel: sales of the area as XLSX (manager only, audited) */
        get: operations["exportManagementRegions"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/management/commission": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Management panel: commission by representative (manager only) */
        get: operations["getManagementCommission"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/management/commission.xlsx": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Management panel: commission as XLSX (manager only, audited) */
        get: operations["exportManagementCommission"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/management/detail": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Management panel: what adds up to one number card (manager only) */
        get: operations["getManagementDetail"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/management/products": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Management panel: ABC curve of products (manager only) */
        get: operations["getManagementProducts"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/management/products.xlsx": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Management panel: ABC curve as XLSX (manager only, audited) */
        get: operations["exportManagementProducts"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/management/orders/{id}/commission": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Commission an order or quotation generates (manager only) */
        get: operations["getManagementOrderCommission"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/management/commission/simulate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Commission scenarios by the registered rules (manager only; writes nothing) */
        post: operations["simulateManagementCommission"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/portfolio/mine": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** The seller's own customer portfolio (seller only; only the linked seller codes) */
        get: operations["getMyPortfolio"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/sync/refresh": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Ask the worker to re-read the Sankhya data now (D-AB B3)
         * @description The API never reads Sankhya: it records the request and the worker runs the read-only steps. Singleton: a refresh already running is returned (reused=true); so is one that finished less than 60 s ago (per-installation cooldown).
         */
        post: operations["startSyncRefresh"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/sync/refresh/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Progress of an on-demand refresh, one step per entity */
        get: operations["getSyncRefresh"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/sync/status": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Age of the Sankhya data shown in the screens */
        get: operations["getSyncStatus"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/sync/events": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Server-sent events: content-free change pings (RT-1)
         * @description text/event-stream. Frames are "event: ping" with data {"topic":"orders"} or {"topic":"reference"}; a comment heartbeat every 25 s. No business data: the client re-reads through the normal authorized endpoints. At most 5 streams per account (429 beyond that). The stream ends when the session is revoked or expires.
         */
        get: operations["getSyncEvents"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/sellers": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List sellers visible to the actor */
        get: operations["listSellers"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/customers": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Customer portfolio (scoped) */
        get: operations["listCustomers"];
        put?: never;
        /**
         * Create a customer in the Force (written to the ERP by the worker)
         * @description Records the creation and waits up to ~8 s (configurable) for the worker to deliver it to the ERP (CUST-RT). 201 with `sendState` `sent` and the real `customerCode`; 202 with `sendState` `pending` when the ERP did not answer in time (delivery continues in the worker; the client shows a pending-send indicator and follows GET /customers/registrations/{id}); 200 with the recorded state on a replay of the same `clientRequestId` and payload. 422 `customer_refused` with `details.fields` (field -> pt-BR text: `sellerCode`, `document`, `stateRegistration`, ...) when validation or the ERP refuses (missing seller, repeated CPF/CNPJ, required field): nothing is left half saved and no correction queue exists; fix the data and POST again with a NEW `clientRequestId`. Seller: automatic for a seller (own ERP code); required for manager/admin (422 on `sellerCode` without any ERP call). 409 idempotency_conflict when the id was used with a different payload; 409 `customer_write_disabled` while the installation has not enabled customer writes. The credit limit is never sent. 400 validation_failed (details.issues) for a malformed body. 429 rate_limited beyond the hourly creation limit. `correctsRegistrationId` is still accepted by old builds and ignored.
         */
        post: operations["createCustomer"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/customers/letters": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Count of visible customers per initial letter (A-Z index) */
        get: operations["listCustomerLetters"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/customers/segments": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Counts of the purchase segments (cards) inside the caller scope */
        get: operations["getCustomerSegments"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/customers/filter-options": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Values offered by the Clientes filters (seller groups inside the caller scope) */
        get: operations["listCustomerFilterOptions"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/customers/registrations": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Customers created in the Force that are not yet in the ERP mirror, or were refused (scoped)
         * @description Each item carries `sendState` (`sent` with `customerCode`, or `pending`) and the legacy `state`/`stateLabel`. A refused customer is not listed (the refusal is answered by POST /customers as 422). Scope: the creator; a manager/admin sees those of the sellers they reach.
         */
        get: operations["listCustomerRegistrations"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/customers/registrations/{registrationId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * One customer registration with its state (scoped)
         * @description A registration outside the actor scope answers 404, like a missing one. Use it to follow an `awaiting_send` customer after the 202 of POST /customers.
         */
        get: operations["getCustomerRegistration"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/customers/registrations/{registrationId}/seller": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /**
         * Set the seller of a pending customer that has none and send it again (manager/admin)
         * @description Manager/admin only (a seller answers 403; outside the actor scope 404). Only a customer not yet delivered (no ERP code). The seller must be an active seller of the ERP mirror (422 customer_refused on sellerCode otherwise). Re-enqueues delivery through the outbox; the API never calls the ERP. Answers the registration view.
         */
        put: operations["setCustomerRegistrationSeller"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/customers/seller-changes": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Move one or many customers to another seller (manager/admin); the worker writes the change to the ERP
         * @description Manager/admin only (seller and representative answer 403). One customer (the ficha) or up to 200 (the filtered list), same call and same format. The customer keeps its seller in the Force until the ERP confirms: each item is recorded as an outbox command (state pending), the call waits a bounded time and then answers 202 with the state of every customer (sent / pending / refused / skipped). A customer outside the actor scope is skipped as not_found, one that already holds the seller as same_seller, one with another edit open as update_in_progress. The target must be an active seller of the mirror (422 customer_refused on sellerCode) and, for a manager whose scope is a team, inside it. Idempotent by clientRequestId (replay answers 200 with the stored states; same id with other content 409). Poll GET /customers/seller-changes/{batchId} while items are pending.
         */
        post: operations["changeCustomerSeller"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/customers/seller-changes/{batchId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * State of a seller swap batch (manager/admin, only the batches the actor created)
         * @description Lists the recorded items (skipped ones are never stored: they exist only in the POST answer). Another account batch answers 404.
         */
        get: operations["getCustomerSellerChange"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/customers/seller-changes/{batchId}/undo": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Undo a seller swap: return the customers to the seller they had (manager/admin)
         * @description Only the customers of that batch that the ERP confirmed and that still hold the swapped-to seller (otherwise skipped as seller_changed / not_undoable); never overwrites a later change. Goes through the same worker path, audit and idempotency (clientRequestId becomes the batchId of the undo). Same answer format as POST /customers/seller-changes with kind undo.
         */
        post: operations["undoCustomerSellerChange"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/customers/{code}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Customer detail (scoped)
         * @description A customer outside the actor scope is reported as 404.
         */
        get: operations["getCustomer"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /**
         * Edit phone, e-mail and notes of a customer (D-AP); written to the ERP by the worker
         * @description Same rule for the site and the app. Allow-list: any other key is refused with 400 validation_failed whose `details.issues[].path` names the field (unrecognized_keys). Seller: only customers of their own portfolio; manager/admin: the portfolio they reach; outside it 404. 409 conflict with `details.reason` `customer_edit_disabled` while `ERP_CUSTOMER_EDIT_ENABLED` is closed (default; nothing is stored and the ERP is never called). With the flag open the change is recorded as a command in the outbox and the API waits up to ~8 s (configurable) for the worker to deliver it (CUST-RT): 200 with `sendState` `sent`; 202 with `sendState` `pending` when the ERP did not answer in time (delivery continues; replay the same `clientRequestId` and payload to follow it: 200); 422 `customer_refused` with `details.fields` (field -> pt-BR text) when the ERP refuses (nothing changes locally; send a new `clientRequestId`). 409 `idempotency_conflict` for the same id with another payload; 409 `customer_update_in_progress` while another edit of the same customer is not yet delivered. `contacts` and `addresses` are accepted by the schema but refused with 409 `details.reason` `customer_edit_field_not_supported` (the ERP mapping is not validated, S5.2); phone, e-mail and notes are the deliverable fields. Never changes name, document, seller, price table, status or limits.
         */
        patch: operations["updateCustomer"];
        trace?: never;
    };
    "/customers/{code}/financial": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Customer financial information (read-only, scoped)
         * @description Open titles and credit information mirrored from the ERP (D-I). A customer outside the actor scope, or an installation that does not show the financial area, is reported as 404.
         */
        get: operations["getCustomerFinancial"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/customers/{code}/order-habits": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Negotiation type most used in the customer's Sales Force orders (read-only, scoped)
         * @description Counts only orders recorded in Sales Force (sent for approval or delivery; drafts and rejected ones excluded), never Sankhya/ERP history. A customer outside the actor scope answers 404, like a missing one.
         */
        get: operations["getCustomerOrderHabits"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/product-groups": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Product groups */
        get: operations["listProductGroups"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/carriers": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Active carriers (transportadoras) mirrored from Sankhya, ordered by name */
        get: operations["listCarriers"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/cities": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** ERP cities (code, name, UF, IBGE) for the customer registration, ordered by UF and name */
        get: operations["listCities"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/customer-price-tables": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Active price tables with mobility (code, name) for the customer registration, ordered by name */
        get: operations["listCustomerPriceTables"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/neighborhoods": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** ERP neighborhoods (code, name) for the customer registration, ordered by name */
        get: operations["listNeighborhoods"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/streets": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** ERP streets (code, name, kind) for the customer registration, ordered by name */
        get: operations["listStreets"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/customers/postal-code/{cep}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Address of a postal code (CEP), matched against the ERP registry
         * @description Looks the CEP up in ViaCEP and, when it does not answer, BrasilAPI (about 2 s each; only the 8 digits leave the server). Never an error for a CEP that is invalid, unknown or whose sources are down: answers 200 with `found: false`. When found, `cityCode` is set when the ERP city matches (IBGE + UF, else name without accents + UF) and `neighborhoodCode` / `streetCode` when the text matches an ERP row; otherwise only the text is returned. Same authorization as customer registration.
         */
        get: operations["lookupPostalCode"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/customers/cnpj/{cnpj}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Company data of a CNPJ (public registry), to prefill the legal-entity registration
         * @description Server-side only: BrasilAPI and, when it does not answer, publica.cnpj.ws (about 3 s each; only the 14 digits leave the server). Answers are kept for 30 days. Never an error for a CNPJ that is invalid, unknown or whose sources are down: answers 200 with `found: false`. Same authorization as customer registration; limited per account (429 `rate_limited`).
         */
        get: operations["lookupCnpj"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/products": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Product catalog with list price context
         * @description With `customerCode` prices are resolved against that customer table (within scope); otherwise against the catalog reference table.
         */
        get: operations["listProducts"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/products/{code}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Product detail with list price context */
        get: operations["getProduct"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/price-tables/{code}/prices": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Current list prices of ONE price table (for the device, one table at a time)
         * @description Only tables used by customers within the caller's scope (the customer's mobile-eligible table, or the configured fallback table when a visible customer has none); any other table, or a missing one, is the same 404 (no oracle). Only products that are mobility-visible, sellable and priced above zero in the effective version; the list price only (no cost, no margin), ordered by product code. The device keeps these per table and applies the table of the customer it is ordering for.
         */
        get: operations["getPriceTablePrices"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/products/{code}/image": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Product image (binary)
         * @description Same access as the catalog: a product the caller cannot see is 404, a seller without a seller link is 403 no_seller_scope. 404 also when the product has no image. The server serves only png, jpeg or webp content it has verified (never svg/html), with `nosniff`, `Content-Disposition: inline` and `Cache-Control: private`. `ETag` is derived from the opaque image version; send it back in `If-None-Match` to get 304. 503 when the image source is unavailable (retry later). The client never supplies a URL or path.
         */
        get: operations["getProductImage"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/product-resolutions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Resolve a batch of product identifiers
         * @description A read, not a write. Each identifier (trimmed) is matched exactly, with no wildcard or fuzzy matching: against the product code when it is all digits without leading zeros ('007' is not code 7), and against the product reference (case-sensitive). One answer per identifier, in request order; a duplicate identifier is answered at each position. found: exactly one visible product; ambiguous: several (up to 5 candidates, ordered by code); not_found: none. A product the configuration hides from the catalog counts as not found. With `customerCode` prices come from that customer table (404 outside the seller scope); otherwise from the catalog reference table. Body up to 128 kB.
         */
        post: operations["resolveProducts"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/orders": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Orders and drafts (scoped) */
        get: operations["listOrders"];
        put?: never;
        /**
         * Create a draft order
         * @description Idempotent on `clientRequestId`: 201 when created, 200 with the original order on a replay of the same payload, 409 idempotency_conflict when the id was used with a different payload. Prices are always computed server-side. `expectedDataset` is required: 409 dataset_mismatch (nothing is written) when it differs from the dataset the server declares, or the server declares none.
         */
        post: operations["createOrder"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/orders/filter-options": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Operations and companies offered by the Vendas filters (scoped)
         * @description Only values that appear in the orders the caller may see; operations come with their name.
         */
        get: operations["listOrderFilterOptions"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/orders/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Order detail (scoped) */
        get: operations["getOrder"];
        /**
         * Replace a draft (optimistic concurrency)
         * @description Full replace. 409 version_conflict when `expectedVersion` is stale; 409 order_not_editable when the order is not a draft. The server recomputes prices and totals. `expectedDataset` is required: 409 dataset_mismatch (the order is not changed) when it differs from the dataset the server declares, or the server declares none.
         */
        put: operations["replaceOrder"];
        post?: never;
        /**
         * Delete a quote or order that never reached Sankhya (D-Y)
         * @description Physical deletion with its items and delivery records. 409 when the order has an ERP number or a delivery is queued or in progress. Recorded in the audit trail.
         */
        delete: operations["deleteOrder"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/orders/{id}/preview-link": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Link to read the PDF of an order still being assembled
         * @description Session, same scope as the order; no body. 409 when the order was already confirmed for Sankhya. The link is public, read-only, expires in 7 days and is shown once; nothing is written to the ERP.
         */
        post: operations["createOrderPreviewLink"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/learn": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Training tracks of the signed-in account
         * @description Any role. The manager track only for the manager role; only lessons with a video.
         */
        get: operations["getLearnTracks"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/learn/lessons/{id}/watched": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Mark a lesson as watched, or not, for the signed-in account */
        put: operations["setLearnLessonWatched"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/learn/lessons/{id}/video": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Video of a lesson (binary, accepts Range)
         * @description Signed-in only; a lesson of the manager track exists only for the manager role. A Range request is answered with 206.
         */
        get: operations["getLearnVideo"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/learn/lessons/{id}/thumbnail": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Thumbnail of a lesson (binary) */
        get: operations["getLearnThumbnail"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/learn/lessons/{id}/captions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Captions of a lesson (WebVTT) */
        get: operations["getLearnCaptions"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/learn/content": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Training content for editing (admin and manager) */
        get: operations["getLearnContent"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/learn/modules": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Create a training module (admin and manager, audited) */
        post: operations["createLearnModule"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/learn/modules/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Change a training module (admin and manager, audited) */
        put: operations["updateLearnModule"];
        post?: never;
        /** Delete a training module and its lessons (admin and manager, audited) */
        delete: operations["deleteLearnModule"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/learn/modules/{id}/move": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Move a module up or down inside its track (admin and manager) */
        post: operations["moveLearnModule"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/learn/modules/{id}/lessons": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Create a lesson (admin and manager, audited) */
        post: operations["createLearnLesson"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/learn/lessons/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Change a lesson (admin and manager, audited) */
        put: operations["updateLearnLesson"];
        post?: never;
        /** Delete a lesson (admin and manager, audited) */
        delete: operations["deleteLearnLesson"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/learn/lessons/{id}/move": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Move a lesson up or down inside its module (admin and manager) */
        post: operations["moveLearnLesson"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/learn/content/import": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Add modules and lessons without videos (admin and manager, audited) */
        post: operations["importLearnContent"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/mail/status": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Whether this installation sends e-mail
         * @description Session, any role. Clients offer sending by e-mail only when `enabled` is true.
         */
        get: operations["getMailStatus"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/orders/{id}/email": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Send the PDF of an order by e-mail, attached
         * @description Session, same scope as the order. The request is queued and delivered by the server; follow it with `getOrderEmailRequest`. 400 for an invalid address; 409 when this installation does not send e-mail. Nothing changes on the order and nothing is written to the ERP.
         */
        post: operations["sendOrderEmail"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/orders/email-requests/{requestId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Status of an e-mail asked for by this account
         * @description Session, only the account that asked (and still reaching the order). The address is never returned.
         */
        get: operations["getOrderEmailRequest"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/orders/{id}/price-review": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Lines of a draft whose table price changed (P-09)
         * @description Compares each line with the price of the table today. Empty `lines` = nothing to review. Same scope as the order.
         */
        get: operations["getOrderPriceReview"];
        put?: never;
        /**
         * Accept or refuse each changed price (P-09)
         * @description One decision for every line the review lists. Accept = the line takes the table price; refuse = the line leaves the order. The server prices again and validates as a normal edit. 409 version_conflict when `expectedVersion` is stale; 409 order_not_editable when the order is not a draft; 400 validation_failed when a decision is missing or the order would be left empty.
         */
        post: operations["resolveOrderPriceReview"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/orders/{id}/edit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Edit an order already sent to Sankhya (delete and recreate the unconfirmed note)
         * @description Owner ruling 2026-11-27. Queues the edit (outbox operation edit_order) and answers 200 with the order in `queued`; the worker revalidates eligibility live (note not confirmed, invoiced, in a load, released or financially settled), deletes the old note and recreates it, keeping the previous ERP note number in the history. Idempotent per `clientRequestId`. 409 conflict (details.reason `not_editable_in_erp`) when the order is not eligible; 409 version_conflict when `expectedVersion` is stale; 409 dataset_mismatch; 409 erp_submission_disabled. The server reprices and revalidates as in a replace.
         */
        post: operations["editOrder"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/orders/{id}/convert": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Turn a quote (saved or already in Sankhya) into an order under the chosen TOP
         * @description Owner 2026-11-30. `topCode` must be an eligible TOP that is not a quote (400 validation_failed, issue convert_target_not_allowed). A quote that never reached Sankhya takes the TOP in place (same record, lines and number; version bumped; a pending approval is invalidated). A quote already sent follows the Editar path (EDIT-1): the edit is queued (outbox edit_order) with the new TOP, the worker revalidates live, deletes the quote note and recreates it as the order with the same origin; the answer is the order in `queued`. Idempotent per `clientRequestId`. 409 not_a_quotation, version_conflict, dataset_mismatch, delivery_in_progress, not_editable_in_erp, erp_submission_disabled.
         */
        post: operations["convertQuote"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/orders/{id}/submit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Submit an order: sends it for discount approval, or (disabled) to the ERP
         * @description The server recomputes the discount authority from the stored lines with the role of the draft OWNER (DISC-5, Q12). Above that authority: 200 with the order in awaiting_approval (idempotent for an order already waiting). Above the director ceiling: 409 discount_blocked. Within authority: 409 erp_submission_disabled until the ERP write-safety gates close (SNK-4/SNK-5).
         */
        post: operations["submitOrder"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/orders/{id}/verify-delivery": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Verify now: asks the worker to check an ambiguous (unknown) delivery by origin right away
         * @description Same delivery record and origin id, no second outbox row and no second note (SNK-4). Only for an order whose delivery is `unknown`; any other state returns the order unchanged. At most one request per order every 60 s (429). The actor is audited.
         */
        post: operations["verifyOrderDelivery"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/orders/{id}/refresh": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Asks the worker to re-read this order in Sankhya now (RT-1)
         * @description Records the request only (the API never calls Sankhya); the worker serves it within seconds and the clients learn the result from the next orders ping. 202 even inside the 10 s per-order cooldown (accepted=false). 404 when the order is outside the caller scope, removed or unknown.
         */
        post: operations["refreshOrder"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/approvals": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Discount approval queue (W-20): the pending requests the caller may decide
         * @description Manager role: requests of the manager level. Admin: requests of the director level ("Diretoria"). Oldest first. Online only; no push.
         */
        get: operations["listApprovals"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/approvals/{id}/approve": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Approve a pending discount request (explicit, audited)
         * @description Only the pool of the request level decides. The comment is optional. 409 approval_not_pending when the request was already decided, invalidated by an edit, or the order is no longer waiting; 409 discount_blocked when the stored lines no longer fit any level under the current limits.
         */
        post: operations["approveApproval"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/approvals/{id}/reject": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Reject a pending discount request (explicit, audited, comment mandatory)
         * @description The order becomes approval_rejected: editable by the seller, never sent as it stands.
         */
        post: operations["rejectApproval"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/release-queue": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Release queue ("Aguardando liberação"): orders waiting for a Sankhya release, by sector (read only)
         * @description Orders sent to Sankhya that hold a pending release line (TSILIB) of Pedidos or Financeiro, oldest waiting first, one row per line and sector. The release is done in Sankhya; the Force never writes it. Admin and manager see every sector; a user listed in `erp.releaseQueue.sectorUsers` sees only the listed sector(s); everyone else (sellers included) is refused with 403. A `sector` filter the caller may not see is 403. Data is the worker's mirror of the Sankhya read (`checkedAt` per row); "Atualizar agora" is POST /sync/refresh. No cost or margin.
         */
        get: operations["listReleaseQueue"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/release-queue/count": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Counter of the release queue for the menu (orders waiting, per sector the caller may see)
         * @description Same visibility as listReleaseQueue (403 when the caller sees no sector). Counts orders, not lines: an order waiting in both sectors counts once in `total`.
         */
        get: operations["getReleaseQueueCount"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/customers/{code}/orders/repeat-last": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Create a new draft from the customer's most recent order ('Repetir último pedido')
         * @description Creates a NEW, independent draft from the customer's most recent NON-cancelled order recorded in Sales Force (never from Sankhya/ERP history, which is not mirrored here), through the same path as `createOrder`, using `clientRequestId` as the draft request id (201 created; 200 with the original draft on a replay of the same request). Only `productCode` and `quantity` are copied from the source order; no price, discount or note. Each line is revalidated against the current catalog and the customer price context; lines whose product is removed, inactive, hidden, not sellable or without a usable price are left out and reported in `skippedLines`, never priced by guess. The new draft is assigned to the customer's CURRENT seller, which may differ from the source order's seller. 409 conflict (details.reason `no_previous_order`) when the customer has no previous order in Sales Force at all. 409 conflict (details.reason `no_usable_lines`, with `skippedLines`) when no line of the source order can be used: no draft is created. The source order is never modified. `expectedDataset` is required: 409 dataset_mismatch (nothing is written) when it differs from the dataset the server declares, or the server declares none.
         */
        post: operations["repeatLastOrder"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/orders/{id}/duplicate-as-order": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Create a new draft order from a quotation ('Duplicar como pedido')
         * @description Creates a NEW, independent draft carrying the installation's default order TOP from an order that carries the quotation TOP and is visible to the caller, through the same path as `createOrder` (201 created; 200 with the original draft on a replay of the same `clientRequestId`). Lines (product, quantity, discount), negotiation type, notes and carrier are copied and each line is revalidated against the current catalog and prices; lines that cannot be ordered now are left out and reported in `skippedLines`, never priced by guess. The source quotation is never modified and no new state exists: the result is an ordinary draft whose `sourceOrderId` points to the quotation. 404 when the source is not visible. 409 conflict (details.reason `not_a_quotation`) when the source does not carry the quotation TOP; `order_top_not_configured` when the installation has no default order TOP; `no_usable_lines` (with `skippedLines`) when no line can be used. `expectedDataset` is required: 409 dataset_mismatch (nothing is written) when it differs from the dataset the server declares.
         */
        post: operations["duplicateAsOrder"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/customers/{code}/order-templates": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Recurring order templates of a customer (scoped)
         * @description Live templates of the customer, by name. A customer outside the actor scope is reported as 404. At most 50 per customer.
         */
        get: operations["listOrderTemplates"];
        put?: never;
        /**
         * Save a recurring order template for a customer
         * @description A saved list of product + quantity (1 to 500 lines, each product once); no price, discount or note. Idempotent on `clientRequestId` per account: 201 when created, 200 with the same template on a replay of the same payload, 409 idempotency_conflict when the id was used with a different payload. 409 conflict (details.reason `template_limit_reached`) beyond 50 live templates for the customer; 409 conflict (`template_name_taken`) when a live template of the customer already has that name, ignoring case. `expectedDataset` is required: 409 dataset_mismatch (nothing is written) when it differs from the dataset the server declares, or the server declares none. Body up to 128 kB.
         */
        post: operations["createOrderTemplate"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/order-templates/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Order template detail (scoped)
         * @description A template of a customer outside the actor scope, or a deleted one, is reported as 404.
         */
        get: operations["getOrderTemplate"];
        /**
         * Replace an order template (optimistic concurrency)
         * @description Full replace of name and lines; the customer never changes. 409 version_conflict when `expectedVersion` is stale; 409 conflict (`template_name_taken`) on a name collision. `expectedDataset` is required: 409 dataset_mismatch (the template is not changed) when it differs from the dataset the server declares, or the server declares none. Body up to 128 kB.
         */
        put: operations["replaceOrderTemplate"];
        post?: never;
        /**
         * Delete an order template (soft delete)
         * @description Orders already created from the template are not affected.
         */
        delete: operations["deleteOrderTemplate"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/order-templates/{id}/use": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Create a new draft order from a template
         * @description Creates a NEW draft for the template customer through the same path as `createOrder`, using `clientRequestId` as the draft request id (201 created; 200 with the original draft on a replay of the same request). Each line is revalidated against the current catalog and the customer price context; lines whose product is removed, inactive, hidden, not sellable or without a usable price are left out and reported in `skippedLines`, never priced by guess. 409 conflict (details.reason `no_usable_lines`, with `skippedLines`) when no line can be used: no draft is created. The draft is independent of the template afterwards. `expectedDataset` is required: 409 dataset_mismatch (nothing is written) when it differs from the dataset the server declares, or the server declares none.
         */
        post: operations["useOrderTemplate"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/tasks": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Tasks of the caller (manager and admin: every task)
         * @description A seller sees only the tasks assigned to them; manager and admin see all tasks. Ordered by due date. The linked customer name is returned only when the customer is inside the caller scope.
         */
        get: operations["listTasks"];
        put?: never;
        /**
         * Create a task (idempotent on id)
         * @description The task id is generated by the client and is the idempotency key: 201 when created, 200 with the same task on a replay of the same payload, 409 idempotency_conflict when the id was used with another payload. The assignee is the caller. A customer outside the caller scope is 404.
         */
        post: operations["createTask"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/tasks/{id}/complete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Complete a task (idempotent)
         * @description Completing a completed task answers the same task. 409 conflict when the task was cancelled. A task of another seller is 404 for a seller.
         */
        post: operations["completeTask"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/tasks/{id}/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Cancel a task (idempotent)
         * @description 409 conflict when the task was already completed.
         */
        post: operations["cancelTask"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/notifications": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Notifications of the caller, newest first
         * @description Only the caller own notifications, with the unread count.
         */
        get: operations["listNotifications"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/notifications/read": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Mark notifications as read
         * @description Omitted `ids` marks every notification of the caller. Ids of other accounts are ignored.
         */
        post: operations["markNotificationsRead"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/push-devices": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /**
         * Register the Expo push token of the device for the caller
         * @description Idempotent. A token already registered moves to the caller account. Mobile only.
         */
        put: operations["registerPushDevice"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/push-devices/remove": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Stop push notifications on this device
         * @description Idempotent: 204 whether or not the token was registered for the caller.
         */
        post: operations["unregisterPushDevice"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/imports/templates/order-items": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Spreadsheet template (.xlsx) to send to a customer: sellable products and a Quantidade column (binary)
         * @description One sheet with the sellable products of the catalog (code, description, unit, reference) and an empty Quantidade column. Never a price, cost or margin. Same profiles as order entry.
         */
        get: operations["getOrderImportTemplate"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/imports/preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Read a spreadsheet and show what an import would do (writes nothing)
         * @description Body: the .xlsx or .csv file base64-encoded (up to 20 MiB decoded, 50,000 rows). Type, size, signature and row count are checked BEFORE the file is parsed: 400 validation_failed with issue import_file_type_not_allowed, import_file_too_large, import_file_unreadable, import_too_many_rows or import_empty. Formulas are never evaluated (the cached cell value is read) and macros never run. Without a mapping the server suggests one by header name. order_items needs customerCode (404 outside the seller scope). Unrecognised rows are listed with the reason and never block the rest. The file content is never logged.
         */
        post: operations["previewImport"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/imports/confirm": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Run an import: a quotation from the recognised lines, or customers through the registration path
         * @description order_items creates ONE quotation (quotation TOP) with the recognised lines, prices computed server-side (409 dataset_mismatch like POST /orders; 409 import_nothing_to_import when no row is recognised). customers records each valid row through the same path as POST /customers (document, CPF/CNPJ validity, duplicate, CEP, seller scope, hourly budget), at most 30 rows per confirm; rejected rows come back with the reason. Idempotent on clientRequestId: a replay does not create anything twice. 200 with the outcome.
         */
        post: operations["confirmImport"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/exports/customers": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Customers (scoped) as CSV or XLSX (internal profiles only)
         * @description Internal profiles with the export grant only; the external representative has no grant (403). Rows follow the same scope as GET /customers. Up to 50,000 rows. Audited on every call (who, what, how many rows, format; never the content).
         */
        get: operations["exportCustomers"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/exports/orders": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Orders and quotations (scoped) as CSV or XLSX (internal profiles only)
         * @description Same grant and audit as the customer export; rows follow the scope of GET /orders. Totals are estimates from list prices; never cost or margin.
         */
        get: operations["exportOrders"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/exports/products": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Catalog products as CSV or XLSX (internal profiles only)
         * @description Same grant and audit as the customer export. Code, description, unit, group, reference and status only: never price, cost or margin.
         */
        get: operations["exportProducts"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        Account: {
            /** Format: uuid */
            id: string;
            username: string;
            displayName: string;
            role: components["schemas"]["AccountRole"];
            sellerCodes: number[];
            photoVersion?: string | null;
            managementPanel?: boolean;
            fullAccess?: boolean;
        };
        /** @enum {string} */
        AccountRole: "admin" | "manager" | "seller" | "technical" | "operations";
        AlternativeTable: {
            tableCode: number;
            validation: components["schemas"]["AlternativeTableValidation"];
            active: boolean;
        };
        /** @enum {string} */
        AlternativeTableValidation: "needs_validation" | "validated";
        AnonymousSession: {
            /** @constant */
            authenticated: false;
            authMode: components["schemas"]["AuthMode"];
        };
        ApiError: {
            code: components["schemas"]["ErrorCode"];
            message: string;
            details?: components["schemas"]["ErrorDetails"];
        };
        /** @enum {string} */
        ApprovalLevel: "manager" | "director";
        ApprovalQueueItem: {
            /** Format: uuid */
            approvalId: string;
            /** Format: uuid */
            orderId: string;
            draftNumber: number;
            customerCode: number;
            customerName: string;
            sellerCode: number | null;
            ownerName: string;
            requestedLevel: components["schemas"]["ApprovalLevel"];
            requestedAt: components["schemas"]["IsoTimestamp"];
            estimatedTotal: components["schemas"]["DecimalString"];
            itemCount: number;
            maxDiscountPercent: components["schemas"]["DecimalString"];
        };
        ApprovalQueueResponse: {
            items: components["schemas"]["ApprovalQueueItem"][];
            page: number;
            pageSize: number;
            total: number;
        };
        ApproveApprovalRequest: {
            comment?: string;
        };
        /** @enum {string} */
        AuthMode: "dev" | "local" | "external";
        AuthenticatedSession: {
            /** @constant */
            authenticated: true;
            authMode: components["schemas"]["AuthMode"];
            account: components["schemas"]["Account"];
            expiresAt: components["schemas"]["IsoTimestamp"];
            appConfig?: components["schemas"]["SessionAppConfig"];
        };
        Carrier: {
            code: number;
            name: string;
        };
        CarriersResponse: {
            items: components["schemas"]["Carrier"][];
        };
        ChangeCustomerSellerRequest: {
            /** Format: uuid */
            clientRequestId: string;
            customerCodes: number[];
            sellerCode: number;
        };
        CitiesResponse: {
            items: components["schemas"]["City"][];
        };
        City: {
            code: number;
            name: string;
            uf: string;
            ibge: string | null;
        };
        CnpjLookup: {
            found: boolean;
            cnpj: string | null;
            legalName: string | null;
            tradeName: string | null;
            postalCode: string | null;
            street: string | null;
            number: string | null;
            complement: string | null;
            neighborhood: string | null;
            city: string | null;
            uf: string | null;
            phone: string | null;
            email: string | null;
            source: ("brasilapi" | "cnpjws") | null;
        };
        CommissionBand: {
            ruleCode: number | null;
            ruleName: string;
            groups: string[];
            floorPercent: string | null;
            ceilingPercent: string | null;
            ratePercent: string;
            base: string;
            value: string;
        };
        CommissionOutsideSellers: {
            sellers: {
                sellerCode: number;
                name: string | null;
            }[];
            updatedAt: components["schemas"]["IsoTimestamp"] | null;
        };
        CommissionSimulation: {
            available: boolean;
            outsideForce: boolean;
            scenarios: {
                discountPercent: string | null;
                base: components["schemas"]["DecimalString"];
                commission: string;
                ratePercent: string | null;
            }[];
        };
        CommissionSimulationRequest: {
            sellerCode: number;
            lines: {
                productCode: number | null;
                gross: components["schemas"]["DecimalString"];
                discountPercent: components["schemas"]["DecimalString"];
            }[];
            scenarios: {
                discountPercent: components["schemas"]["DecimalString"] | null;
            }[];
        };
        CompleteTaskRequest: {
            completedAt?: components["schemas"]["IsoTimestamp"];
        };
        ConfigurationProvenanceEntry: {
            table: string;
            column: string;
            filter?: string;
            readAt: components["schemas"]["IsoTimestamp"];
        } | {
            /** @constant */
            source: "base";
        };
        ConfigurationResponse: {
            contentHash: string | null;
            configuration: components["schemas"]["ConfigurationSummary"];
            syncStates: components["schemas"]["SyncState"][];
            gateway: {
                mode: components["schemas"]["GatewayMode"];
            };
            integration: components["schemas"]["IntegrationSummary"];
        };
        /** @enum {string} */
        ConfigurationSourceKind: "sankhya" | "bootstrap-file" | "demo";
        ConfigurationSummary: {
            /** @constant */
            schemaVersion: 1;
            source: {
                kind: components["schemas"]["ConfigurationSourceKind"];
                version: string;
                syncedAt: components["schemas"]["IsoTimestamp"];
                base?: {
                    /** @constant */
                    kind: "bootstrap-file";
                    version: string;
                };
            };
            general: {
                appMinimumVersion?: string;
                enabled: boolean;
                enabledCompanyCodes: number[];
                defaultCompanyCode?: number | null;
            };
            sales: {
                orderTopCode: number | null;
                eligibleOrderTopCodes?: number[];
                orderStockLocationCode?: number | null;
                /** @enum {string} */
                expedicaoDefault?: "S" | "N";
                orderLayout?: components["schemas"]["OrderLayoutConfiguration"];
                quotationTopCode: number | null;
                defaultNegotiationTypeCode: number | null;
                negotiationTypes: components["schemas"]["NegotiationType"][];
                orderBehavior: {
                    allowDraftWithoutPrice: boolean;
                    decimalQuantities?: boolean;
                };
                topAllowlist?: number[];
                negotiationTypeExclusions?: number[];
                quoteTopCodes?: number[];
                topLabels?: {
                    code: number;
                    label: string;
                }[];
                skipConfirmationTopCodes?: number[];
                topRules?: {
                    code: number;
                    hasIpi: boolean | null;
                    addsIpiToTotal: boolean | null;
                    priceBase: string | null;
                    bonus: boolean | null;
                    quote: boolean | null;
                    sharedDifal: boolean | null;
                    alwaysRequiresRelease: boolean | null;
                }[];
                confirmationBehavior: components["schemas"]["ConfirmationBehavior"];
                discountAuthorityMode: components["schemas"]["DiscountAuthorityMode"];
            };
            customers: {
                portfolioOwnership: {
                    strategy: components["schemas"]["PortfolioOwnershipStrategy"];
                };
                customerWithoutPriceTable: components["schemas"]["CustomerWithoutPriceTablePolicy"];
                creditFeatures: {
                    showCreditLimit: boolean;
                };
                historyDays?: number;
                purchasedWindowDays?: number;
                eligibility?: {
                    activeOnly: boolean;
                    requiredFlags: string[];
                    columnIn: {
                        column: string;
                        values: string[];
                    }[];
                };
                accountSellerLinkCount: number;
            };
            products: {
                sellableUsageValues: string[];
                showInactive: boolean;
                productWithoutPrice: {
                    visible: boolean;
                    orderable: boolean;
                };
                mobilityFilter?: components["schemas"]["MobilityFilter"];
            };
            pricing: {
                /** @constant */
                customerTableStrategy: "customer_table";
                fallbackStrategy: components["schemas"]["FallbackStrategy"];
                fallbackTableCode: number | null;
                catalogReferenceTableCode: number | null;
                /** @constant */
                missingPrice: "no_price_state";
                mobilePriceTableCodes?: number[];
                alternativeTable?: components["schemas"]["AlternativeTable"];
            };
            financial: {
                showFinancialArea: boolean;
                overdueTitles: boolean;
                creditChecks: boolean;
            };
            features: components["schemas"]["FeatureFlags"];
            erp?: {
                orderStatusDisplay?: components["schemas"]["OrderStatusDisplay"][];
                liberationEventLabels?: {
                    [key: string]: string;
                };
                confirmAfterInclude?: boolean;
                orderStage?: {
                    reviewEvents?: {
                        event: number;
                        cascadeSequence?: number;
                    }[];
                    reviewSector?: string;
                    financialSector?: string;
                    finalRereadWindowHours?: number;
                    bothSectorsEvents?: number[];
                };
                releaseQueue?: {
                    sectorUsers?: {
                        [key: string]: number[];
                    };
                };
            };
            provenance?: {
                [key: string]: components["schemas"]["ConfigurationProvenanceEntry"];
            };
        };
        /** @enum {string} */
        ConfirmationBehavior: "manual" | "automatic" | "disabled";
        ConvertQuoteRequest: {
            /** Format: uuid */
            clientRequestId: string;
            expectedVersion: number;
            expectedDataset: components["schemas"]["DatasetIdentity"];
            topCode: number;
            belowMinimumAccepted?: boolean;
        };
        CreateCustomerRequest: {
            /** Format: uuid */
            clientRequestId: string;
            document: string;
            name: string;
            /** @default null */
            tradeName: string | null;
            /** @default R */
            icmsClassification: components["schemas"]["IcmsClassification"];
            /** @default null */
            stateRegistration: string | null;
            /** @default null */
            phone: string | null;
            /** @default null */
            email: string | null;
            /** @default null */
            notes: string | null;
            priceTableCode?: number;
            /** @default [] */
            addresses: components["schemas"]["CustomerAddressInput"][];
            sellerCode?: number;
            /** Format: uuid */
            correctsRegistrationId?: string;
        };
        CreateCustomerResponse: {
            /** Format: uuid */
            registrationId: string;
            status: components["schemas"]["CustomerRegistrationStatus"];
            state: components["schemas"]["CustomerState"];
            sendState: components["schemas"]["CustomerSendState"];
            customerCode: number | null;
            originKey: string;
        };
        CreateLearnLesson: {
            title: string;
            summary?: string;
            durationMinutes?: number | null;
            youtubeUrl?: string | null;
        };
        CreateLearnModule: {
            /** @enum {string} */
            track: "seller" | "manager";
            title: string;
        };
        CreateMinimumOrderRuleRequest: {
            scope?: components["schemas"]["MinimumOrderScope"];
            sellerCode?: number;
            state?: string;
            city?: string;
            minimumValue: string;
            action: components["schemas"]["MinimumOrderAction"];
        };
        CreateOrderRequest: {
            /** Format: uuid */
            clientRequestId: string;
            expectedDataset: components["schemas"]["DatasetIdentity"];
            customerCode: number;
            topCode?: number | null;
            carrierCode?: number | null;
            freightType?: components["schemas"]["FreightType"] | null;
            discountAboveLimitAccepted?: boolean;
            negotiationTypeCode: number | null;
            notes: string | null;
            items: components["schemas"]["OrderItemInput"][];
            belowMinimumAccepted?: boolean;
        };
        CreateOrderTemplateRequest: {
            /** Format: uuid */
            clientRequestId: string;
            expectedDataset: components["schemas"]["DatasetIdentity"];
            name: string;
            items: components["schemas"]["OrderTemplateItem"][];
        };
        CreateSellerDiscountRuleRequest: {
            sellerCode: number;
            targetKind: components["schemas"]["DiscountRuleTargetKind"];
            targetCode: number | null;
            maxPercent: string;
        };
        CreateShareLinkResponse: {
            link: components["schemas"]["ShareLinkView"];
            token: string;
            path: string;
        };
        CreateTaskRequest: {
            /** Format: uuid */
            id: string;
            /** @enum {string} */
            type: "call" | "visit" | "email" | "whatsapp" | "meeting" | "other";
            title: string;
            /** @default null */
            description: string | null;
            dueAt: components["schemas"]["IsoTimestamp"];
            /** @default null */
            reminderLeadMinutes: number | null;
            /** @default null */
            customerCode: number | null;
        };
        CustomerAddressInput: {
            cityCode: number;
            /** @default 0 */
            streetCode: number;
            /** @default 0 */
            neighborhoodCode: number;
            /** @default null */
            streetName: string | null;
            /** @default null */
            neighborhoodName: string | null;
            /** @default null */
            number: string | null;
            /** @default null */
            complement: string | null;
            /** @default null */
            postalCode: string | null;
        };
        CustomerContactInput: {
            name: string;
            /** @default null */
            role: string | null;
            /** @default null */
            phone: string | null;
            /** @default null */
            email: string | null;
        };
        CustomerDetail: {
            code: number;
            name: string;
            tradeName: string | null;
            document: string | null;
            active: boolean;
            blocked: boolean;
            sellerCode: number | null;
            sellerName: string | null;
            priceTableCode: number | null;
            overdue?: boolean;
            personType?: ("F" | "J") | null;
            city?: string | null;
            state?: string | null;
            contactVersion?: string;
            registry?: components["schemas"]["CustomerRegistry"];
            defaultCarrierCode?: string | null;
            priceTableName: string | null;
            resolvedPriceTable: {
                code: number;
                /** @enum {string} */
                source: "customer" | "fallback";
            } | null;
            creditLimit: components["schemas"]["DecimalString"] | null;
            monthlyCreditLimit: components["schemas"]["DecimalString"] | null;
            syncedAt: components["schemas"]["IsoTimestamp"];
        };
        CustomerFilterOptions: {
            groups: {
                code: number;
                name: string;
            }[];
        };
        CustomerFinancial: {
            customerCode: number;
            creditLimit: components["schemas"]["DecimalString"] | null;
            monthlyCreditLimit: components["schemas"]["DecimalString"] | null;
            blocked: boolean;
            blockReason: string | null;
            situation: string | null;
            summary: {
                openCount: number;
                openAmount: components["schemas"]["DecimalString"];
                overdueCount: number | null;
                overdueAmount: components["schemas"]["DecimalString"] | null;
                oldestOverdueDueDate: string | null;
            };
            titles: components["schemas"]["CustomerFinancialTitle"][];
            checkedAt: components["schemas"]["IsoTimestamp"];
        };
        CustomerFinancialTitle: {
            nufin: number;
            documentNumber: number | null;
            dueDate: string;
            amount: components["schemas"]["DecimalString"];
            balance: components["schemas"]["DecimalString"];
            overdue: boolean;
        };
        CustomerLettersResponse: {
            letters: {
                letter: string;
                count: number;
            }[];
        };
        CustomerListItem: {
            code: number;
            name: string;
            tradeName: string | null;
            document: string | null;
            active: boolean;
            blocked: boolean;
            sellerCode: number | null;
            sellerName: string | null;
            priceTableCode: number | null;
            overdue?: boolean;
            personType?: ("F" | "J") | null;
            city?: string | null;
            state?: string | null;
            contactVersion?: string;
            registry?: components["schemas"]["CustomerRegistry"];
            defaultCarrierCode?: string | null;
        };
        CustomerOrderHabits: {
            orderCount: number;
            mostUsedNegotiationTypeCode: number | null;
            mostUsedNegotiationOrderCount: number;
            lastFreightType: components["schemas"]["FreightType"] | null;
        };
        CustomerPriceTable: {
            code: number;
            name: string;
        };
        CustomerPriceTablesResponse: {
            items: components["schemas"]["CustomerPriceTable"][];
            defaultCode: number | null;
        };
        CustomerPriceVersion: {
            customerCode: number;
            tableCode: number | null;
            tableName: string | null;
            options: components["schemas"]["PriceVersionOption"][];
            selection: components["schemas"]["CustomerPriceVersionSelection"] | null;
            effectiveVersionId: number | null;
            /** @enum {string} */
            effectiveSource: "chosen" | "current";
        };
        CustomerPriceVersionSelection: {
            versionId: number;
            /** Format: date */
            validUntil: string;
            validUntilAt: components["schemas"]["IsoTimestamp"];
            active: boolean;
            version: number;
            updatedAt: components["schemas"]["IsoTimestamp"];
            updatedByName: string | null;
        };
        /** @enum {string} */
        CustomerReasonCode: "document_already_registered" | "required_field" | "erp_refused" | "invalid_command" | "review_needed";
        /** @enum {string} */
        CustomerRegistrationStatus: "pending" | "confirmed" | "rejected" | "unknown";
        CustomerRegistrationView: {
            /** Format: uuid */
            registrationId: string;
            state: components["schemas"]["CustomerState"];
            stateLabel: string;
            sendState: components["schemas"]["CustomerSendState"];
            status: components["schemas"]["CustomerRegistrationStatus"];
            customerCode: number | null;
            originKey: string;
            document: string;
            name: string;
            sellerCode: number | null;
            reasonCode: components["schemas"]["CustomerReasonCode"] | null;
            reasonMessage: string | null;
            correctsRegistrationId: string | null;
            createdAt: components["schemas"]["IsoTimestamp"];
            updatedAt: components["schemas"]["IsoTimestamp"];
        };
        CustomerRegistrationsResponse: {
            items: components["schemas"]["CustomerRegistrationView"][];
        };
        CustomerRegistry: {
            postalCode: string | null;
            street: string | null;
            number: string | null;
            complement: string | null;
            neighborhood: string | null;
            city: string | null;
            state: string | null;
            mobile: string | null;
            phone: string | null;
            email: string | null;
        };
        /** @enum {string} */
        CustomerSegment: "month" | "week" | "today" | "no_orders_30d" | "never";
        CustomerSegmentsResponse: {
            total: number;
            month: number;
            week: number;
            today: number;
            noOrders30d: number;
            never: number;
        };
        CustomerSellerChangeItem: {
            customerCode: number;
            fromSellerCode: number;
            toSellerCode: number;
            state: components["schemas"]["CustomerSellerChangeState"];
            updateId: string | null;
            reasonCode: components["schemas"]["CustomerSellerChangeReason"] | null;
            reasonMessage: string | null;
            undoable: boolean;
        };
        /** @enum {string} */
        CustomerSellerChangeReason: "not_found" | "same_seller" | "update_in_progress" | "seller_changed" | "not_undoable" | "erp_refused" | "review_needed";
        CustomerSellerChangeResponse: {
            /** Format: uuid */
            batchId: string;
            /** @enum {string} */
            kind: "change" | "undo";
            items: components["schemas"]["CustomerSellerChangeItem"][];
            total: number;
            sent: number;
            pending: number;
            refused: number;
            skipped: number;
        };
        /** @enum {string} */
        CustomerSellerChangeState: "pending" | "sent" | "refused" | "skipped";
        /** @enum {string} */
        CustomerSendState: "sent" | "pending";
        /** @enum {string} */
        CustomerSort: "name" | "-name" | "code" | "-code";
        /** @enum {string} */
        CustomerState: "draft" | "awaiting_send" | "sent" | "needs_correction";
        /** @enum {string} */
        CustomerWithoutPriceTablePolicy: "no_resolved_table" | "use_fallback_table";
        CustomersResponse: {
            items: components["schemas"]["CustomerListItem"][];
            page: number;
            pageSize: number;
            total: number;
        };
        DashboardResponse: {
            generatedAt: components["schemas"]["IsoTimestamp"];
            scope: components["schemas"]["DashboardScope"];
            groups: components["schemas"]["MetricGroup"][];
            recentOrders: components["schemas"]["OrderListItem"][];
        };
        DashboardScope: {
            /** @enum {string} */
            kind: "all" | "sellers";
            sellerCodes: number[];
        };
        DatasetIdentity: {
            environment: string;
            datasetId: string;
        };
        DaysOff: {
            days: {
                day: string;
                /** @enum {string} */
                kind: "holiday" | "vacation" | "half" | "worked";
                automatic: boolean;
                name: string | null;
            }[];
        };
        DecimalString: string;
        /** @enum {string} */
        DiscountAuthorityMode: "erp" | "force";
        /** @enum {string} */
        DiscountAuthorityStatus: "not_evaluated" | "within_authority" | "needs_manager" | "needs_director" | "blocked";
        DiscountLimits: {
            seller: string;
            manager: string;
            director: string;
        };
        DiscountLimitsResponse: {
            limits: components["schemas"]["DiscountLimits"];
            provisional: boolean;
            revision: string;
            updatedAt: components["schemas"]["IsoTimestamp"];
        };
        /** @enum {string} */
        DiscountRuleTargetKind: "product" | "subgroup" | "group" | "none";
        DuplicateAsOrderRequest: {
            /** Format: uuid */
            clientRequestId: string;
            expectedDataset: components["schemas"]["DatasetIdentity"];
            belowMinimumAccepted?: boolean;
        };
        EditOrderRequest: {
            /** Format: uuid */
            clientRequestId: string;
            expectedVersion: number;
            expectedDataset: components["schemas"]["DatasetIdentity"];
            customerCode: number;
            topCode?: number | null;
            carrierCode?: number | null;
            freightType?: components["schemas"]["FreightType"] | null;
            discountAboveLimitAccepted?: boolean;
            negotiationTypeCode: number | null;
            notes: string | null;
            items: components["schemas"]["OrderItemInput"][];
        };
        ErpSubmissionDisabledError: {
            /** @constant */
            code: "erp_submission_disabled";
            message: string;
            details?: components["schemas"]["ErrorDetails"];
        };
        /** @enum {string} */
        ErrorCode: "validation_failed" | "customer_refused" | "unauthenticated" | "invalid_credentials" | "access_not_configured" | "app_not_permitted" | "forbidden" | "not_found" | "conflict" | "version_conflict" | "idempotency_conflict" | "order_not_editable" | "installation_not_enabled" | "erp_submission_disabled" | "discount_blocked" | "approval_not_pending" | "dataset_mismatch" | "no_seller_scope" | "customer_without_seller" | "customer_ineligible" | "link_reconciliation_required" | "rate_limited" | "service_unavailable" | "internal_error";
        ErrorDetails: {
            issues?: components["schemas"]["ErrorIssue"][];
        } & {
            [key: string]: unknown;
        };
        ErrorIssue: {
            path: string;
            code: string;
            message?: string;
        };
        /** @enum {string} */
        ExportFormat: "csv" | "xlsx";
        /** @enum {string} */
        FallbackStrategy: "none" | "fixed_table";
        FeatureFlags: {
            [key: string]: boolean;
        };
        /** @enum {string} */
        FieldSupport: "SUPPORTED" | "READ_ONLY" | "IGNORED_UNTIL_NEEDED";
        ForceSettings: {
            maxDaysWithoutSync: number;
            defaultPriceTableCode: number;
            updatedAt: components["schemas"]["IsoTimestamp"];
        };
        /** @enum {string} */
        FreightType: "CIF" | "FOB" | "SEM_FRETE";
        /** @enum {string} */
        GatewayMode: "fake" | "live" | "unknown";
        GoalFigure: {
            target: components["schemas"]["DecimalString"] | null;
            realized: components["schemas"]["DecimalString"] | null;
            percent: string | null;
        };
        GoalsResponse: {
            month: string;
            goalsSyncedAt: components["schemas"]["IsoTimestamp"] | null;
            salesSyncedAt: components["schemas"]["IsoTimestamp"] | null;
            total: {
                revenue: components["schemas"]["GoalFigure"];
                quantity: components["schemas"]["GoalFigure"];
                positivation: components["schemas"]["PositivationFigure"] | null;
            };
            salesParts: {
                invoiced: components["schemas"]["DecimalString"];
                openOrders: components["schemas"]["DecimalString"];
                previousBalance: components["schemas"]["DecimalString"];
                sold: components["schemas"]["DecimalString"];
            } | null;
            bySeller: components["schemas"]["SellerGoalRow"][];
        };
        HealthResponse: {
            /** @constant */
            status: "ok";
        };
        /** @enum {string} */
        IcmsClassification: "C" | "I" | "P" | "R" | "T" | "X";
        ImportConfirmRequest: {
            type: components["schemas"]["ImportType"];
            fileName: string;
            contentBase64: string;
            customerCode?: number;
            mapping?: components["schemas"]["ImportMapping"];
            /** Format: uuid */
            clientRequestId: string;
            expectedDataset?: components["schemas"]["DatasetIdentity"];
        };
        ImportField: {
            id: string;
            label: string;
            required: boolean;
        };
        ImportLearnContent: {
            modules: {
                /** @enum {string} */
                track: "seller" | "manager";
                title: string;
                lessons: {
                    title: string;
                    summary?: string;
                    durationMinutes?: number | null;
                }[];
            }[];
        };
        ImportMapping: {
            [key: string]: string | null;
        };
        ImportPreview: {
            type: components["schemas"]["ImportType"];
            fields: components["schemas"]["ImportField"][];
            headers: string[];
            mapping: components["schemas"]["ImportMapping"];
            missingRequired: string[];
            totalRows: number;
            recognized: number;
            rejected: number;
            skippedBlank: number;
            sample: components["schemas"]["ImportPreviewRow"][];
            errors: components["schemas"]["ImportRowIssue"][];
            errorsTruncated: boolean;
        };
        ImportPreviewRequest: {
            type: components["schemas"]["ImportType"];
            fileName: string;
            contentBase64: string;
            customerCode?: number;
            mapping?: components["schemas"]["ImportMapping"];
        };
        ImportPreviewRow: {
            row: number;
            ok: boolean;
            label: string | null;
            quantity: string | null;
            reason: string | null;
        };
        ImportResult: {
            type: components["schemas"]["ImportType"];
            created: number;
            rejected: number;
            pending: number;
            skippedBlank: number;
            orderId: string | null;
            draftNumber: number | null;
            errors: components["schemas"]["ImportRowIssue"][];
            errorsTruncated: boolean;
        };
        ImportRowIssue: {
            row: number;
            reason: string;
        };
        /** @enum {string} */
        ImportType: "order_items" | "customers";
        IntegrationSummary: {
            /** @enum {string} */
            state: "ok" | "degraded" | "not_configured";
            gatewayMode: components["schemas"]["GatewayMode"];
            lastSuccessAt: components["schemas"]["IsoTimestamp"] | null;
            failingEntities: string[];
            message: string | null;
        };
        IpiRef: {
            /** @constant */
            status: "rate";
            percentual: string;
        } | {
            /** @constant */
            status: "tariff";
        } | {
            /** @constant */
            status: "exempt";
        } | {
            /** @constant */
            status: "unavailable";
        };
        /** Format: date-time */
        IsoTimestamp: string;
        ItemIpi: {
            /** @constant */
            status: "estimated";
            amount: components["schemas"]["DecimalString"];
            percentual: components["schemas"]["DecimalString"];
        } | {
            /** @constant */
            status: "unavailable";
        } | {
            /** @constant */
            status: "tariff";
        } | {
            /** @constant */
            status: "exempt";
            amount: components["schemas"]["DecimalString"];
        };
        LearnContent: {
            modules: {
                /** Format: uuid */
                id: string;
                /** @enum {string} */
                track: "seller" | "manager";
                title: string;
                lessons: {
                    /** Format: uuid */
                    id: string;
                    title: string;
                    summary: string;
                    durationMinutes: number | null;
                    videoId: string | null;
                    hasVideo: boolean;
                }[];
            }[];
        };
        LearnLesson: {
            /** Format: uuid */
            id: string;
            title: string;
            summary: string;
            durationMinutes: number | null;
            videoId: string | null;
            video: components["schemas"]["LearnVideo"] | null;
            watched: boolean;
        };
        LearnModule: {
            /** Format: uuid */
            id: string;
            title: string;
            lessons: components["schemas"]["LearnLesson"][];
        };
        LearnTracks: {
            tracks: {
                /** @enum {string} */
                track: "seller" | "manager";
                modules: components["schemas"]["LearnModule"][];
            }[];
        };
        LearnVideo: {
            version: string;
            bytes: number;
            thumbnailVersion: string | null;
            captionsVersion: string | null;
        };
        LearnWatched: {
            watched: boolean;
        };
        ListPriceContext: {
            /** @constant */
            state: "priced";
            unitPrice: components["schemas"]["DecimalString"];
            tableCode: number;
            versionId: number;
            noPriceReason: null;
        } | {
            /** @constant */
            state: "zero";
            unitPrice: components["schemas"]["DecimalString"];
            tableCode: number;
            versionId: number;
            noPriceReason: null;
        } | {
            /** @constant */
            state: "none";
            unitPrice: null;
            tableCode: number | null;
            versionId: number | null;
            noPriceReason: components["schemas"]["NoPriceReason"];
        };
        /** @enum {string} */
        ListPriceState: "priced" | "zero" | "none";
        LoginRequest: {
            username: string;
            password: string;
            /** @enum {string} */
            client?: "web" | "app";
        };
        MailStatus: {
            enabled: boolean;
        };
        ManagementCommission: {
            month: string;
            availableMonths: string[];
            syncedAt: components["schemas"]["IsoTimestamp"] | null;
            referenceDate: string;
            groupOptions: components["schemas"]["ManagementRef"][];
            supervisorOptions: components["schemas"]["ManagementRef"][];
            total: {
                invoiced: components["schemas"]["DecimalString"];
                conventional: string;
                promo: string;
                billing: string;
                payable: string;
                forecast: string;
            };
            sellers: {
                sellerCode: number;
                name: string;
                region: string | null;
                invoiced: components["schemas"]["DecimalString"];
                outsideForce: boolean;
                conventional: string | null;
                promo: string | null;
                billing: string | null;
                payable: string | null;
                forecast: string | null;
                averageDiscountPercent: string | null;
                bands: components["schemas"]["CommissionBand"][];
                promoBase: string;
            }[];
        };
        ManagementCustomers: {
            month: string;
            availableMonths: string[];
            syncedAt: components["schemas"]["IsoTimestamp"] | null;
            referenceDate: string;
            groupOptions: components["schemas"]["ManagementRef"][];
            supervisorOptions: components["schemas"]["ManagementRef"][];
            counts: components["schemas"]["PortfolioCounts"];
            newCustomers: {
                value: number;
                previous: number | null;
            };
            reactivated: {
                value: number;
                previous: number | null;
            };
            atRisk: {
                value: number;
                previous: number | null;
            };
            stopped: {
                value: number;
                previous: number | null;
            };
            bySeller: {
                sellerCode: number;
                name: string;
                active: number;
                atRisk: number;
                stopped: number;
                activePercent: string | null;
            }[];
            movement: {
                month: string;
                newCustomers: number;
                reactivated: number;
                stopped: number;
            }[];
            reactivations: {
                total: number;
                value: components["schemas"]["DecimalString"];
                items: components["schemas"]["PortfolioCustomer"][];
            };
            atRiskList: {
                total: number;
                value: components["schemas"]["DecimalString"];
                items: components["schemas"]["PortfolioCustomer"][];
            };
            stoppedList: {
                total: number;
                value: components["schemas"]["DecimalString"];
                items: components["schemas"]["PortfolioCustomer"][];
            };
        };
        ManagementDetail: {
            /** @enum {string} */
            card: "invoiced" | "invoicedWeek" | "openOrders" | "previousBalance" | "monthSales" | "newCustomers" | "reactivated" | "atRisk" | "stopped" | "commissionConventional" | "commissionPromo" | "commissionBilling" | "commissionPayable" | "servedCustomers" | "productsSold" | "performance" | "abcA" | "abcB" | "abcC";
            month: string;
            /** @enum {string} */
            unit: "money" | "count" | "percent";
            average?: string | null;
            total: string;
            bySeller: {
                sellerCode: number | null;
                name: string;
                value: string;
            }[];
            parts: {
                /** @enum {string} */
                card: "invoiced" | "invoicedWeek" | "openOrders" | "previousBalance" | "monthSales" | "newCustomers" | "reactivated" | "atRisk" | "stopped" | "commissionConventional" | "commissionPromo" | "commissionBilling" | "commissionPayable" | "servedCustomers" | "productsSold" | "performance" | "abcA" | "abcB" | "abcC";
                value: string;
                sign: 1 | -1;
            }[];
            items: components["schemas"]["ManagementDetailItem"][];
        };
        ManagementDetailItem: {
            key: string;
            /** @enum {string} */
            kind: "document" | "customer" | "billing" | "product" | "month";
            label?: string | null;
            number: number | null;
            customerCode: number | null;
            customerName: string | null;
            sellerName: string | null;
            date: string | null;
            value: string;
            orderId: string | null;
        };
        ManagementFigures: {
            goal: components["schemas"]["DecimalString"] | null;
            week: components["schemas"]["DecimalString"];
            invoiced: components["schemas"]["DecimalString"];
            openOrders: components["schemas"]["DecimalString"];
            total: components["schemas"]["DecimalString"];
            previousBalance: components["schemas"]["DecimalString"];
            monthSales: components["schemas"]["DecimalString"];
            missing: components["schemas"]["DecimalString"] | null;
            invoicedPercent: string | null;
            openPercent: string | null;
            missingPercent: string | null;
            totalPercent: string | null;
            attainedPercent: string | null;
        };
        ManagementMonth: {
            month: string;
            availableMonths: string[];
            syncedAt: components["schemas"]["IsoTimestamp"] | null;
            weekStart: string;
            referenceDate: string;
            total: components["schemas"]["ManagementFigures"];
            groups: {
                code: number;
                name: string;
                figures: components["schemas"]["ManagementFigures"];
            }[];
            groupOptions: components["schemas"]["ManagementRef"][];
            supervisorOptions: components["schemas"]["ManagementRef"][];
            sellers: components["schemas"]["ManagementSellerRow"][];
        };
        ManagementOrderCommission: {
            available: boolean;
            outsideForce: boolean;
            sellerCode: number | null;
            sellerName: string | null;
            base: components["schemas"]["DecimalString"];
            commission: string;
            lines: {
                productCode: number;
                productName: string;
                gross: components["schemas"]["DecimalString"];
                discountPercent: string;
                base: components["schemas"]["DecimalString"];
                ratePercent: string;
                commission: string;
                ruleName: string | null;
            }[];
        };
        ManagementOutlook: {
            month: string;
            forecast: {
                expected: components["schemas"]["DecimalString"];
                low: components["schemas"]["DecimalString"] | null;
                high: components["schemas"]["DecimalString"] | null;
                goalPercent: string | null;
                closedDays: number;
                remainingDays: number;
                curve: {
                    workDay: number;
                    current: components["schemas"]["DecimalString"] | null;
                    previous: components["schemas"]["DecimalString"] | null;
                }[];
            } | null;
            leadTimes: {
                month: string;
                medianDays: number;
                invoices: number;
            }[];
        };
        ManagementOverdue: {
            total: number;
            items: {
                customerCode: number;
                name: string;
                city: string | null;
                sellerName: string | null;
                lastPurchase: string;
                intervalDays: number;
                lateDays: number;
                averageOrder: components["schemas"]["DecimalString"];
            }[];
        };
        ManagementProducts: {
            month: string;
            availableMonths: string[];
            syncedAt: components["schemas"]["IsoTimestamp"] | null;
            /** @enum {string} */
            period: "month" | "quarter" | "semester" | "year";
            from: string;
            to: string;
            total: components["schemas"]["DecimalString"];
            classes: {
                /** @enum {string} */
                abc: "A" | "B" | "C";
                count: number;
                value: components["schemas"]["DecimalString"];
                share: string | null;
            }[];
            items: {
                productCode: number;
                name: string;
                value: components["schemas"]["DecimalString"];
                share: string;
                cumulative: string;
                /** @enum {string} */
                abc: "A" | "B" | "C";
            }[];
            productGroups: components["schemas"]["ManagementRef"][];
            productSubgroups: {
                code: number;
                name: string;
                groupCode: number;
            }[];
            sellers: components["schemas"]["ManagementRef"][];
            customerName: string | null;
        };
        ManagementRef: {
            code: number;
            name: string;
        };
        ManagementRegionEvolution: {
            uf: string;
            month: string;
            months: {
                month: string;
                value: components["schemas"]["DecimalString"];
            }[];
            days: {
                day: string;
                value: components["schemas"]["DecimalString"];
            }[];
        };
        ManagementRegions: {
            month: string;
            availableMonths: string[];
            syncedAt: components["schemas"]["IsoTimestamp"] | null;
            referenceDate: string;
            groupOptions: components["schemas"]["ManagementRef"][];
            supervisorOptions: components["schemas"]["ManagementRef"][];
            /** @enum {string} */
            level: "country" | "state" | "city" | "neighborhood";
            uf: string | null;
            city: string | null;
            neighborhood: string | null;
            value: components["schemas"]["DecimalString"];
            share: string | null;
            macroRegions: {
                name: string;
                value: components["schemas"]["DecimalString"];
                share: string | null;
            }[];
            areas: {
                key: string;
                name: string;
                ibge: string | null;
                value: components["schemas"]["DecimalString"];
                share: string | null;
            }[];
            customers: {
                customerCode: number;
                name: string;
                orders: number;
                value: components["schemas"]["DecimalString"];
            }[];
            sellers: {
                sellerCode: number;
                name: string;
                region: string | null;
            }[];
            products: {
                productCode: number;
                name: string;
                value: components["schemas"]["DecimalString"];
                share: string | null;
            }[];
        };
        ManagementSellerDetail: {
            month: string;
            seller: {
                sellerCode: number;
                name: string;
                region: string | null;
                supervisor: components["schemas"]["ManagementRef"] | null;
                group: components["schemas"]["ManagementRef"] | null;
            };
            figures: components["schemas"]["ManagementFigures"];
            performance: {
                level: ("high" | "medium" | "low") | null;
                percent: string | null;
            };
            productCount: number;
            productCountDelta: number | null;
            evolution: {
                year: number;
                previousYear: number;
                months: {
                    month: number;
                    current: components["schemas"]["DecimalString"] | null;
                    previous: components["schemas"]["DecimalString"] | null;
                    goal: components["schemas"]["DecimalString"] | null;
                }[];
            };
            comparisons: {
                quarter: {
                    value: components["schemas"]["DecimalString"];
                    percent: string | null;
                    againstFrom: string;
                    againstTo: string;
                };
                semester: {
                    value: components["schemas"]["DecimalString"];
                    percent: string | null;
                    againstFrom: string;
                    againstTo: string;
                };
                year: {
                    value: components["schemas"]["DecimalString"];
                    percent: string | null;
                    againstFrom: string;
                    againstTo: string;
                };
            };
            portfolio?: components["schemas"]["ManagementSellerPortfolio"] | null;
            topProducts: {
                productCode: number;
                name: string;
                value: components["schemas"]["DecimalString"];
            }[];
        };
        ManagementSellerPortfolio: {
            counts: components["schemas"]["PortfolioCounts"];
            newCustomers: number;
            reactivated: number;
            served: number;
            servedDelta: number | null;
        };
        ManagementSellerRow: {
            sellerCode: number;
            name: string;
            region: string | null;
            supervisor: components["schemas"]["ManagementRef"] | null;
            group: components["schemas"]["ManagementRef"] | null;
            figures: components["schemas"]["ManagementFigures"];
        };
        MarkNotificationsReadRequest: {
            ids?: string[];
        };
        Metric: {
            key: string;
            label: string;
            value: components["schemas"]["MetricValue"] | null;
            description: string | null;
        };
        MetricGroup: {
            key: components["schemas"]["MetricGroupKey"];
            label: string;
            demo: boolean;
            metrics: components["schemas"]["Metric"][];
        };
        /** @enum {string} */
        MetricGroupKey: "portfolio" | "catalog" | "orders" | "credit" | "positivation";
        MetricValue: {
            /** @constant */
            kind: "count";
            value: number;
        } | {
            /** @constant */
            kind: "money";
            value: components["schemas"]["DecimalString"];
        } | {
            /** @constant */
            kind: "percent";
            value: components["schemas"]["DecimalString"];
        };
        /** @enum {string} */
        MinimumOrderAction: "block" | "warn";
        MinimumOrderRuleRecord: {
            /** Format: uuid */
            id: string;
            scope: components["schemas"]["MinimumOrderScope"];
            sellerCode: number | null;
            sellerName: string | null;
            state: string | null;
            city: string | null;
            minimumValue: string;
            action: components["schemas"]["MinimumOrderAction"];
            updatedAt: components["schemas"]["IsoTimestamp"];
        };
        /** @enum {string} */
        MinimumOrderScope: "seller" | "state" | "city";
        MinimumOrderSettings: {
            negotiationAction: components["schemas"]["MinimumOrderAction"];
            items: components["schemas"]["MinimumOrderRuleRecord"][];
        };
        MobilityFilter: {
            sourceField: string;
            allowedValues: string[];
            validation: components["schemas"]["MobilityFilterValidation"];
            mode: components["schemas"]["MobilityFilterMode"];
        };
        /** @enum {string} */
        MobilityFilterMode: "disabled" | "enforced";
        /** @enum {string} */
        MobilityFilterValidation: "pending_validation" | "validated";
        MoveLearnItem: {
            /** @enum {string} */
            direction: "up" | "down";
        };
        MyDiscountLimitsResponse: {
            sellerCode: number | null;
            rules: components["schemas"]["SellerDiscountRule"][];
        };
        MyMinimumOrderResponse: {
            negotiationAction: components["schemas"]["MinimumOrderAction"];
            rule: {
                minimumValue: string;
                action: components["schemas"]["MinimumOrderAction"];
            } | null;
            places: {
                state: string;
                city: string | null;
                minimumValue: string;
                action: components["schemas"]["MinimumOrderAction"];
            }[];
        };
        MyPortfolio: {
            month: string;
            syncedAt: components["schemas"]["IsoTimestamp"] | null;
            counts: components["schemas"]["PortfolioCounts"];
            newCustomers: number;
            reactivated: number;
            atRisk: {
                customerCode: number;
                name: string;
                city: string | null;
                months: number;
                phone: string | null;
            }[];
            stopped: {
                customerCode: number;
                name: string;
                city: string | null;
                months: number;
                phone: string | null;
            }[];
        };
        NegotiationType: {
            code: number;
            label: string;
            sellable?: boolean;
            minimumOrderValue?: string;
        };
        Neighborhood: {
            code: number;
            name: string;
        };
        NeighborhoodsResponse: {
            items: components["schemas"]["Neighborhood"][];
        };
        /** @enum {string} */
        NoPriceReason: "no_resolved_table" | "no_effective_version" | "no_price_row";
        Notification: {
            /** Format: uuid */
            id: string;
            /** @enum {string} */
            category: "order" | "customer" | "task" | "owner";
            title: string;
            body: string;
            /** @enum {string} */
            refType: "order" | "customer_registration" | "task" | "owner_view";
            refId: string;
            readAt: components["schemas"]["IsoTimestamp"] | null;
            createdAt: components["schemas"]["IsoTimestamp"];
        };
        NotificationsResponse: {
            items: components["schemas"]["Notification"][];
            unreadCount: number;
        };
        OrderApproval: {
            requestedLevel: components["schemas"]["ApprovalLevel"];
            requestedAt: components["schemas"]["IsoTimestamp"];
            /** @enum {string} */
            decision: "pending" | "approved" | "rejected" | "invalidated";
            decidedAt: components["schemas"]["IsoTimestamp"] | null;
            decidedByName: string | null;
            comment: string | null;
        };
        /** @enum {string} */
        OrderDateField: "createdAt" | "updatedAt";
        OrderDetail: {
            /** Format: uuid */
            id: string;
            draftNumber: number;
            customerCode: number;
            customerName: string;
            sellerCode: number | null;
            sellerName?: string | null;
            invoiceNumber?: number | null;
            negotiationTypeName?: string | null;
            status: components["schemas"]["OrderStatus"];
            /** @enum {string} */
            origin?: "seller" | "customer_link";
            external?: boolean;
            topCode: number | null;
            topName?: string | null;
            companyCode?: number | null;
            loadOrder?: number | null;
            canConvert?: boolean;
            carrierCode: number | null;
            freightType: components["schemas"]["FreightType"] | null;
            discountAboveLimitAccepted?: boolean;
            estimatedTotal: components["schemas"]["DecimalString"];
            grandTotalEstimated?: components["schemas"]["DecimalString"];
            itemCount: number;
            isPartial: boolean;
            erpNumber: number | null;
            erpStatus: {
                code: number;
                label: string;
                invoiceNumber: number | null;
                checkedAt: components["schemas"]["IsoTimestamp"];
                releaseEvents?: {
                    code: number;
                    label: string | null;
                }[];
            } | null;
            erpRelease?: {
                /** @enum {string} */
                state: "awaiting" | "released" | "denied";
                checkedAt: components["schemas"]["IsoTimestamp"];
                events?: {
                    code: number;
                    label: string | null;
                    /** @enum {string} */
                    state: "awaiting" | "released" | "denied";
                }[];
            } | null;
            erpBilling?: {
                /** @enum {string} */
                state: "cancelled" | "denied" | "awaiting_release" | "invoiced" | "awaiting_billing" | "sent";
                invoicedAt?: string | null;
                nfeAuthorized?: boolean;
                items?: {
                    sequence: number;
                    productCode: number;
                    invoicedQuantity: string;
                    cutQuantity: string;
                }[];
            } | null;
            erpStage?: {
                /** @enum {string} */
                stage: "sent_to_force" | "send_error" | "quotation" | "received" | "in_review" | "financial_check" | "in_dispatch" | "in_invoicing" | "invoiced" | "barred";
                label: string;
                pendingSector: string | null;
                releaseLevel?: components["schemas"]["ReleaseLevel"] | null;
                nunota: number | null;
                invoiceNumber: number | null;
                updatedAt: components["schemas"]["IsoTimestamp"];
                checkedAt?: components["schemas"]["IsoTimestamp"] | null;
                readError?: {
                    errorClass: string;
                    errorCode: string;
                    at: components["schemas"]["IsoTimestamp"];
                } | null;
            } | null;
            erpDelivery?: {
                errorClass: string;
                errorCode: string | null;
                message?: string | null;
            } | null;
            review: components["schemas"]["OrderReview"] | null;
            canEdit?: boolean;
            version: number;
            createdAt: components["schemas"]["IsoTimestamp"];
            updatedAt: components["schemas"]["IsoTimestamp"];
            negotiationTypeCode: number | null;
            notes: string | null;
            erpDocument?: {
                total: components["schemas"]["DecimalString"];
                ipiAmount: components["schemas"]["DecimalString"] | null;
                freightAmount: components["schemas"]["DecimalString"] | null;
                carrierName: string | null;
            };
            sourceOrderId: string | null;
            discountAuthority: components["schemas"]["DiscountAuthorityStatus"];
            expedicao?: boolean;
            approval: components["schemas"]["OrderApproval"] | null;
            items: components["schemas"]["OrderItemDetail"][];
            totals: components["schemas"]["OrderTotals"];
            ipi?: components["schemas"]["OrderIpi"];
            convertTargets?: {
                code: number;
                name: string;
            }[];
            dryRun?: {
                at: components["schemas"]["IsoTimestamp"];
                payloadHash: string;
            } | null;
            convertedInto?: {
                /** Format: uuid */
                id: string;
                draftNumber: number;
                erpNumber: number | null;
            } | null;
            sendBlocks?: {
                lineNo: number;
                productCode: number;
                /** @enum {string} */
                code: "product_without_mobility" | "product_without_price" | "product_unavailable" | "product_inactive";
                message: string;
            }[];
        };
        OrderEmailRequestCreated: {
            /** Format: uuid */
            requestId: string;
        };
        OrderEmailRequestStatus: {
            /** @enum {string} */
            status: "pending" | "sending" | "sent" | "failed";
            problem: ("auth" | "unavailable" | "recipient_rejected" | "unknown") | null;
        };
        OrderEntryConfiguration: {
            dataset: components["schemas"]["DatasetIdentity"] | null;
            general: {
                enabled: boolean;
                erpSubmissionEnabled?: boolean;
                clientCreationEnabled?: boolean;
                clientEditEnabled?: boolean;
            };
            sales: {
                defaultNegotiationTypeCode: number | null;
                negotiationTypes: components["schemas"]["NegotiationType"][];
                orderBehavior: {
                    allowDraftWithoutPrice: boolean;
                };
                discountAuthorityMode: components["schemas"]["DiscountAuthorityMode"];
                orderTops: {
                    defaultTopCode: number | null;
                    quotationTopCode: number | null;
                    eligibleTopCodes: number[];
                    quoteTopCodes?: number[];
                    options?: {
                        code: number;
                        name: string;
                        isQuote: boolean;
                    }[];
                    newDocumentTopCode?: number | null;
                    rules?: {
                        code: number;
                        hasIpi: boolean | null;
                        addsIpiToTotal: boolean | null;
                        priceBase: string | null;
                        bonus: boolean | null;
                        quote: boolean | null;
                        sharedDifal: boolean | null;
                        alwaysRequiresRelease: boolean | null;
                    }[];
                };
            };
            products: {
                productWithoutPrice: {
                    orderable: boolean;
                };
            };
        };
        OrderFilterOptions: {
            operations: {
                code: number;
                name: string;
            }[];
            companies: {
                code: number;
                name: string;
            }[];
        };
        /** @enum {string} */
        OrderGroup: "unsent" | "sent";
        OrderIpi: {
            ipiEstimated: components["schemas"]["DecimalString"];
            grandTotalEstimated: components["schemas"]["DecimalString"];
            unavailableLineCount: number;
            tariffLineCount: number;
            exemptLineCount: number;
            isPartial: boolean;
        };
        OrderItemDetail: {
            lineNo: number;
            productCode: number;
            productDescription: string;
            unit: string;
            quantity: components["schemas"]["DecimalString"];
            unitListPrice: components["schemas"]["DecimalString"] | null;
            priceState: components["schemas"]["ListPriceState"];
            priceTableCode: number | null;
            priceVersionId: number | null;
            discountPercent: components["schemas"]["DecimalString"];
            erpIpiAmount?: components["schemas"]["DecimalString"] | null;
            estimatedLineTotal: components["schemas"]["DecimalString"] | null;
            ipi?: components["schemas"]["ItemIpi"];
            image?: components["schemas"]["ProductImage"] | null;
            barcode?: string | null;
        };
        OrderItemInput: {
            productCode: number;
            quantity: components["schemas"]["DecimalString"];
            discountPercent?: components["schemas"]["DecimalString"];
        };
        OrderLayoutConfiguration: {
            layoutNumber: number | null;
            fieldSupport: {
                header: {
                    [key: string]: components["schemas"]["FieldSupport"];
                };
                items: {
                    [key: string]: components["schemas"]["FieldSupport"];
                };
                unlistedFields: components["schemas"]["FieldSupport"];
            };
        };
        OrderListItem: {
            /** Format: uuid */
            id: string;
            draftNumber: number;
            customerCode: number;
            customerName: string;
            sellerCode: number | null;
            sellerName?: string | null;
            invoiceNumber?: number | null;
            negotiationTypeName?: string | null;
            status: components["schemas"]["OrderStatus"];
            /** @enum {string} */
            origin?: "seller" | "customer_link";
            external?: boolean;
            topCode: number | null;
            topName?: string | null;
            companyCode?: number | null;
            loadOrder?: number | null;
            canConvert?: boolean;
            carrierCode: number | null;
            freightType: components["schemas"]["FreightType"] | null;
            discountAboveLimitAccepted?: boolean;
            estimatedTotal: components["schemas"]["DecimalString"];
            grandTotalEstimated?: components["schemas"]["DecimalString"];
            itemCount: number;
            itemPreview: string[];
            isPartial: boolean;
            erpNumber: number | null;
            erpStatus: {
                code: number;
                label: string;
                invoiceNumber: number | null;
                checkedAt: components["schemas"]["IsoTimestamp"];
                releaseEvents?: {
                    code: number;
                    label: string | null;
                }[];
            } | null;
            erpRelease?: {
                /** @enum {string} */
                state: "awaiting" | "released" | "denied";
                checkedAt: components["schemas"]["IsoTimestamp"];
                events?: {
                    code: number;
                    label: string | null;
                    /** @enum {string} */
                    state: "awaiting" | "released" | "denied";
                }[];
            } | null;
            erpBilling?: {
                /** @enum {string} */
                state: "cancelled" | "denied" | "awaiting_release" | "invoiced" | "awaiting_billing" | "sent";
                invoicedAt?: string | null;
                nfeAuthorized?: boolean;
                items?: {
                    sequence: number;
                    productCode: number;
                    invoicedQuantity: string;
                    cutQuantity: string;
                }[];
            } | null;
            erpStage?: {
                /** @enum {string} */
                stage: "sent_to_force" | "send_error" | "quotation" | "received" | "in_review" | "financial_check" | "in_dispatch" | "in_invoicing" | "invoiced" | "barred";
                label: string;
                pendingSector: string | null;
                releaseLevel?: components["schemas"]["ReleaseLevel"] | null;
                nunota: number | null;
                invoiceNumber: number | null;
                updatedAt: components["schemas"]["IsoTimestamp"];
                checkedAt?: components["schemas"]["IsoTimestamp"] | null;
                readError?: {
                    errorClass: string;
                    errorCode: string;
                    at: components["schemas"]["IsoTimestamp"];
                } | null;
            } | null;
            erpDelivery?: {
                errorClass: string;
                errorCode: string | null;
                message?: string | null;
            } | null;
            review: components["schemas"]["OrderReview"] | null;
            canEdit?: boolean;
            version: number;
            createdAt: components["schemas"]["IsoTimestamp"];
            updatedAt: components["schemas"]["IsoTimestamp"];
        };
        OrderPreviewLink: {
            path: string;
            /** Format: date-time */
            expiresAt: string;
        };
        OrderPriceReview: {
            /** Format: uuid */
            orderId: string;
            version: number;
            lines: components["schemas"]["PriceReviewLine"][];
        };
        /** @enum {string} */
        OrderProductMatch: "any" | "all";
        OrderRefreshAccepted: {
            accepted: boolean;
        };
        OrderReview: {
            /** @constant */
            status: "needs_review";
            /** @constant */
            reason: "customer_ineligible";
            /** @enum {string} */
            customerBlock: "customer_unavailable" | "customer_inactive" | "customer_blocked" | "customer_without_seller";
        };
        /** @enum {string} */
        OrderSort: "updatedAt" | "-updatedAt" | "draftNumber" | "-draftNumber" | "nunota" | "-nunota" | "customer" | "-customer" | "createdAt" | "-createdAt" | "stage" | "-stage";
        /** @enum {string} */
        OrderStatus: "draft" | "awaiting_approval" | "approved" | "approval_rejected" | "queued" | "sent" | "rejected" | "unknown";
        OrderStatusDisplay: {
            code: string;
            label: string;
            color?: string;
            canEdit: boolean;
            canDuplicate: boolean;
            canDelete: boolean;
        };
        OrderTemplate: {
            /** Format: uuid */
            id: string;
            customerCode: number;
            name: string;
            version: number;
            itemCount: number;
            createdAt: components["schemas"]["IsoTimestamp"];
            updatedAt: components["schemas"]["IsoTimestamp"];
        };
        OrderTemplateDetail: {
            /** Format: uuid */
            id: string;
            customerCode: number;
            name: string;
            version: number;
            itemCount: number;
            createdAt: components["schemas"]["IsoTimestamp"];
            updatedAt: components["schemas"]["IsoTimestamp"];
            items: components["schemas"]["OrderTemplateItem"][];
        };
        OrderTemplateItem: {
            productCode: number;
            quantity: components["schemas"]["DecimalString"];
        };
        OrderTemplatesResponse: {
            items: components["schemas"]["OrderTemplate"][];
        };
        OrderTotals: {
            estimatedTotal: components["schemas"]["DecimalString"];
            lineCount: number;
            unpricedLineCount: number;
            isPartial: boolean;
        };
        OrdersResponse: {
            items: components["schemas"]["OrderListItem"][];
            page: number;
            pageSize: number;
            total: number;
            removedIds?: string[];
        };
        OwnerView: {
            today: string;
            syncedAt: components["schemas"]["IsoTimestamp"] | null;
            forecast: {
                month: string;
                invoiced: components["schemas"]["DecimalString"];
                goal: components["schemas"]["DecimalString"] | null;
                outlook: {
                    expected: components["schemas"]["DecimalString"];
                    low: components["schemas"]["DecimalString"] | null;
                    high: components["schemas"]["DecimalString"] | null;
                    goalPercent: string | null;
                    closedDays: number;
                    remainingDays: number;
                    curve: {
                        workDay: number;
                        current: components["schemas"]["DecimalString"] | null;
                        previous: components["schemas"]["DecimalString"] | null;
                    }[];
                } | null;
            } | null;
            attention: {
                /** @enum {string} */
                kind: "sales_below" | "out_of_stock" | "overdue" | "overdue_customers";
                value: string;
                customers?: {
                    customerCode: number;
                    name: string;
                    value: string;
                }[];
            }[] | null;
            receivables: {
                overdue: components["schemas"]["DecimalString"];
                upTo30: components["schemas"]["DecimalString"];
                from31To90: components["schemas"]["DecimalString"];
                over90: components["schemas"]["DecimalString"];
                next30: components["schemas"]["DecimalString"];
                debtors: {
                    customerCode: number;
                    name: string;
                    value: components["schemas"]["DecimalString"];
                    days: number;
                }[];
                coming: {
                    customerCode: number;
                    name: string;
                    value: components["schemas"]["DecimalString"];
                    dueDate: string;
                }[];
            } | null;
            customers: {
                entered: number;
                newCustomers: number;
                reactivated: number;
                stopped: number;
                active: number;
                atRisk: number;
                stoppedTotal: number;
                atRiskList: {
                    customerCode: number;
                    name: string;
                    value: components["schemas"]["DecimalString"];
                }[];
            } | null;
            production: {
                total: number;
                out: number;
                short: number;
                items: {
                    productCode: number;
                    name: string;
                    rank: number;
                    /** @enum {string} */
                    state: "out" | "short";
                    free: string;
                    perDay: string;
                    daysLeft: string;
                }[];
            } | null;
            growth: {
                month: string;
                previous: string;
                states: {
                    uf: string;
                    value: components["schemas"]["DecimalString"];
                    previous: components["schemas"]["DecimalString"];
                    changePercent: string | null;
                }[];
            } | null;
            incomplete: {
                month: string;
                invoicedOrders: number;
                missingOrders: number;
                percent: components["schemas"]["DecimalString"] | null;
                value: components["schemas"]["DecimalString"];
                discontinuedValue: components["schemas"]["DecimalString"];
                products: {
                    productCode: number;
                    name: string;
                    orders: number;
                    quantity: components["schemas"]["DecimalString"];
                    value: components["schemas"]["DecimalString"];
                    discontinued: boolean;
                }[];
            } | null;
            goalGap: {
                missing: components["schemas"]["DecimalString"];
                openOrders: components["schemas"]["DecimalString"];
                quotes: components["schemas"]["DecimalString"];
                overdueCustomers: components["schemas"]["DecimalString"];
                openOrdersList: {
                    customerCode: number;
                    name: string;
                    value: components["schemas"]["DecimalString"];
                }[];
                quotesList: {
                    customerCode: number;
                    name: string;
                    value: components["schemas"]["DecimalString"];
                }[];
                overdueList: {
                    customerCode: number;
                    name: string;
                    value: components["schemas"]["DecimalString"];
                }[];
            } | null;
            dropped?: {
                total: number;
                items: {
                    customerCode: number;
                    name: string;
                    group: string;
                    months: number;
                    value: components["schemas"]["DecimalString"];
                }[];
            } | null;
            dependency: {
                percent: string | null;
                total: components["schemas"]["DecimalString"];
                customers: {
                    customerCode: number;
                    name: string;
                    value: components["schemas"]["DecimalString"];
                    percent: string;
                }[];
            } | null;
        };
        OwnerViewAccess: {
            granted: boolean;
            digestEnabled: boolean;
            canGrant: boolean;
        };
        OwnerViewAccounts: {
            accounts: {
                accountId: string;
                name: string;
                role: string;
                granted: boolean;
                email: string | null;
                extraEmails: string[];
            }[];
            recipients: string[];
        };
        PhotoCrop: {
            x: number;
            y: number;
            width: number;
            height: number;
        };
        PortfolioCounts: {
            active: number;
            atRisk: number;
            stopped: number;
            total: number;
        };
        PortfolioCustomer: {
            customerCode: number;
            name: string;
            city: string | null;
            sellerName: string | null;
            months: number;
            value: components["schemas"]["DecimalString"];
        };
        /** @enum {string} */
        PortfolioOwnershipStrategy: "customer_seller_field" | "explicit_account_links" | "all_visible";
        PositivationFigure: {
            positivated: number;
            total: number;
            percent: string | null;
        };
        PostalCodeLookup: {
            found: boolean;
            postalCode: string | null;
            street: string | null;
            neighborhood: string | null;
            city: string | null;
            uf: string | null;
            cityCode: number | null;
            neighborhoodCode: number | null;
            streetCode: number | null;
            source: ("erp" | "viacep" | "brasilapi") | null;
        };
        PriceContext: {
            customerCode: number | null;
            tableCode: number | null;
            tableName: string | null;
            /** @enum {string} */
            source: "customer" | "fallback" | "catalog_reference" | "none";
        };
        PriceException: {
            customerCode: number;
            tableCode: number;
            versionId: number;
            /** Format: date */
            validUntil: string;
            validUntilAt: components["schemas"]["IsoTimestamp"];
        };
        PriceExceptionPricesResponse: {
            tableCode: number;
            versionId: number;
            effectiveFrom: components["schemas"]["IsoTimestamp"];
            items: {
                productCode: number;
                unitPrice: components["schemas"]["DecimalString"];
            }[];
            page: number;
            pageSize: number;
            total: number;
        };
        PriceExceptionsResponse: {
            items: components["schemas"]["PriceException"][];
            serverTime: components["schemas"]["IsoTimestamp"];
        };
        /** @enum {string} */
        PriceReviewDecision: "accept" | "refuse";
        PriceReviewLine: {
            lineNo: number;
            productCode: number;
            productDescription: string;
            unit: string;
            quantity: components["schemas"]["DecimalString"];
            previousUnitPrice: components["schemas"]["DecimalString"] | null;
            currentUnitPrice: components["schemas"]["DecimalString"] | null;
        };
        PriceTablePrice: {
            productCode: number;
            unitPrice: components["schemas"]["DecimalString"];
        };
        PriceTablePricesResponse: {
            tableCode: number;
            tableName: string | null;
            versionId: number;
            effectiveFrom: string;
            items: components["schemas"]["PriceTablePrice"][];
            page: number;
            pageSize: number;
            total: number;
        };
        PriceVersionOption: {
            versionId: number;
            effectiveFrom: components["schemas"]["IsoTimestamp"];
            /** Format: date */
            effectiveFromDate: string;
            label: string;
            current: boolean;
        };
        ProductDetail: {
            code: number;
            description: string;
            active: boolean;
            sellable: boolean;
            unit: string;
            brand: string | null;
            reference: string | null;
            groupCode: number | null;
            groupName: string | null;
            quantityStep?: string | null;
            maxDiscountPercent?: string | null;
            barcode?: string | null;
            usageCode: string | null;
            listPrice: components["schemas"]["ListPriceContext"];
            image?: components["schemas"]["ProductImage"] | null;
            ipi?: components["schemas"]["IpiRef"];
            priceContext: components["schemas"]["PriceContext"];
        };
        ProductGroup: {
            code: number;
            name: string;
            parentCode: number | null;
            degree: number;
            hasChildren: boolean;
            subtreeCodes: number[];
        };
        ProductGroupsResponse: {
            items: components["schemas"]["ProductGroup"][];
            hierarchical: boolean;
            hasUngrouped: boolean;
        };
        ProductImage: {
            version: string;
            thumbnailUrl: string;
            url: string;
        };
        /** @enum {string} */
        ProductImageVariant: "thumb" | "full";
        ProductListItem: {
            code: number;
            description: string;
            active: boolean;
            sellable: boolean;
            unit: string;
            brand: string | null;
            reference: string | null;
            groupCode: number | null;
            groupName: string | null;
            quantityStep?: string | null;
            maxDiscountPercent?: string | null;
            barcode?: string | null;
            usageCode?: string | null;
            listPrice: components["schemas"]["ListPriceContext"];
            image?: components["schemas"]["ProductImage"] | null;
            ipi?: components["schemas"]["IpiRef"];
        };
        ProductResolutionItem: {
            identifier: string;
            status: components["schemas"]["ProductResolutionStatus"];
            product?: components["schemas"]["ProductListItem"];
            candidates?: components["schemas"]["ProductListItem"][];
        };
        /** @enum {string} */
        ProductResolutionStatus: "found" | "not_found" | "ambiguous";
        /** @enum {string} */
        ProductSort: "description" | "-description" | "code" | "-code";
        ProductsResponse: {
            items: components["schemas"]["ProductListItem"][];
            page: number;
            pageSize: number;
            total: number;
            priceContext: components["schemas"]["PriceContext"];
        };
        ProfilePhoto: {
            version: string;
            /** @constant */
            contentType: "image/webp";
            sizePx: number;
            updatedAt: components["schemas"]["IsoTimestamp"];
        };
        PutProfilePhotoRequest: {
            /** @enum {string} */
            contentType: "image/jpeg" | "image/png" | "image/webp";
            dataBase64: string;
            crop?: components["schemas"]["PhotoCrop"];
        };
        ReadyResponse: {
            /** @enum {string} */
            status: "ready" | "degraded" | "not_ready";
            checks: {
                /** @enum {string} */
                database: "ok" | "fail";
                migrations: {
                    /** @enum {string} */
                    status: "ok" | "behind" | "ahead" | "unknown";
                    applied: string | null;
                    expected: string | null;
                };
            };
            integration: components["schemas"]["IntegrationSummary"];
        };
        RegisterPushDeviceRequest: {
            token: string;
            /** @enum {string} */
            platform: "android" | "ios";
        };
        RejectApprovalRequest: {
            comment: string;
        };
        ReleaseLevel: {
            /** @enum {string} */
            state: "awaiting" | "none" | "not_confirmed";
            level: number | null;
            text: string | null;
        };
        ReleaseQueueCountResponse: {
            total: number;
            sectors: components["schemas"]["ReleaseQueueSectorCount"][];
            lastCheckedAt: components["schemas"]["IsoTimestamp"] | null;
        };
        ReleaseQueueItem: {
            nunota: number;
            /** Format: uuid */
            orderId: string;
            draftNumber: number;
            sector: string;
            event: number;
            cascadeSequence: number | null;
            eventLabel: string | null;
            releaseLevel?: components["schemas"]["ReleaseLevel"] | null;
            customerCode: number;
            customerName: string;
            sellerCode: number | null;
            sellerName: string | null;
            estimatedTotal: components["schemas"]["DecimalString"];
            topCode: number | null;
            topName?: string | null;
            orderedAt: components["schemas"]["IsoTimestamp"];
            waitingSince: components["schemas"]["IsoTimestamp"];
            waitingSinceSource: components["schemas"]["WaitingSinceSource"];
            waitingMinutes: number;
            firstSeenAt: components["schemas"]["IsoTimestamp"];
            assignedUserCode: number | null;
            checkedAt: components["schemas"]["IsoTimestamp"];
        };
        ReleaseQueueResponse: {
            items: components["schemas"]["ReleaseQueueItem"][];
            page: number;
            pageSize: number;
            total: number;
        };
        ReleaseQueueSectorCount: {
            sector: string;
            count: number;
        };
        RepeatLastOrderRequest: {
            /** Format: uuid */
            clientRequestId: string;
            expectedDataset: components["schemas"]["DatasetIdentity"];
            belowMinimumAccepted?: boolean;
        };
        RepeatLastOrderResponse: {
            order: components["schemas"]["OrderDetail"];
            skippedLines: components["schemas"]["SkippedTemplateLine"][];
        };
        ReplaceOrderRequest: {
            expectedVersion: number;
            expectedDataset: components["schemas"]["DatasetIdentity"];
            customerCode: number;
            topCode?: number | null;
            carrierCode?: number | null;
            freightType?: components["schemas"]["FreightType"] | null;
            discountAboveLimitAccepted?: boolean;
            negotiationTypeCode: number | null;
            notes: string | null;
            items: components["schemas"]["OrderItemInput"][];
        };
        ReplaceOrderTemplateRequest: {
            expectedVersion: number;
            expectedDataset: components["schemas"]["DatasetIdentity"];
            name: string;
            items: components["schemas"]["OrderTemplateItem"][];
        };
        ResolvePriceReviewRequest: {
            expectedVersion: number;
            expectedDataset: components["schemas"]["DatasetIdentity"];
            decisions: {
                lineNo: number;
                decision: components["schemas"]["PriceReviewDecision"];
            }[];
        };
        ResolveProductsRequest: {
            customerCode?: number;
            identifiers: string[];
        };
        ResolveProductsResponse: {
            items: components["schemas"]["ProductResolutionItem"][];
            priceContext: components["schemas"]["PriceContext"];
        };
        Seller: {
            code: number;
            name: string;
            active: boolean;
        };
        /** @enum {string} */
        SellerDiscountKind: "general" | "group" | "subgroup" | "product" | "default";
        SellerDiscountRule: {
            kind: components["schemas"]["SellerDiscountKind"];
            code: number | null;
            percent: string;
        };
        SellerDiscountRuleRecord: {
            /** Format: uuid */
            id: string;
            sellerCode: number;
            sellerName: string | null;
            targetKind: components["schemas"]["DiscountRuleTargetKind"];
            targetCode: number | null;
            targetName: string | null;
            maxPercent: string;
            updatedAt: components["schemas"]["IsoTimestamp"];
        };
        SellerDiscountRulesResponse: {
            items: components["schemas"]["SellerDiscountRuleRecord"][];
        };
        SellerGoalRow: {
            sellerCode: number;
            sellerName: string | null;
            revenue: components["schemas"]["GoalFigure"];
            quantity: components["schemas"]["GoalFigure"];
            positivation: components["schemas"]["PositivationFigure"] | null;
        };
        SellersResponse: {
            items: components["schemas"]["Seller"][];
        };
        SendOrderEmailRequest: {
            to: string;
        };
        SessionAppConfig: {
            offlineMaxDays: number;
            defaultPriceTableCode?: number;
        };
        SessionResponse: components["schemas"]["AuthenticatedSession"] | components["schemas"]["AnonymousSession"];
        SetCustomerRegistrationSellerRequest: {
            sellerCode: number;
        };
        SetDayOffRequest: {
            kind: ("holiday" | "vacation" | "half" | "worked") | null;
        };
        SetLearnWatched: {
            watched: boolean;
        };
        SetOwnerDigestRequest: {
            enabled: boolean;
        };
        SetOwnerViewAccessRequest: {
            granted: boolean;
            /** Format: email */
            email?: string;
            extraEmails?: string[];
        };
        SetOwnerViewRecipientsRequest: {
            emails: string[];
        };
        ShareLinkPage: {
            customerName: string;
            sellerName: string;
            groups: components["schemas"]["ProductGroup"][];
            items: components["schemas"]["ShareProduct"][];
            cart: {
                productCode: number;
                quantity: components["schemas"]["DecimalString"];
            }[];
            expiresAt: components["schemas"]["IsoTimestamp"];
        };
        /** @enum {string} */
        ShareLinkState: "generated" | "opened" | "answered" | "expired" | "revoked";
        ShareLinkView: {
            /** Format: uuid */
            id: string;
            customerCode: number;
            state: components["schemas"]["ShareLinkState"];
            createdAt: components["schemas"]["IsoTimestamp"];
            expiresAt: components["schemas"]["IsoTimestamp"];
            openedAt: components["schemas"]["IsoTimestamp"] | null;
            usedAt: components["schemas"]["IsoTimestamp"] | null;
            revokedAt: components["schemas"]["IsoTimestamp"] | null;
            orderId: string | null;
        };
        ShareLinksResponse: {
            items: components["schemas"]["ShareLinkView"][];
        };
        ShareProduct: {
            code: number;
            description: string;
            unit: string;
            groupCode: number | null;
            groupName: string | null;
            quantityStep: string | null;
            unitPrice: components["schemas"]["DecimalString"];
            ipi?: components["schemas"]["IpiRef"];
            hasImage: boolean;
        };
        SkippedTemplateLine: {
            lineNo: number;
            productCode: number;
            reason: components["schemas"]["TemplateLineSkipReason"];
        };
        StartSyncRefreshResponse: {
            /** Format: uuid */
            id: string;
            status: components["schemas"]["SyncRefreshStatus"];
            requestedAt: components["schemas"]["IsoTimestamp"];
            startedAt: components["schemas"]["IsoTimestamp"] | null;
            finishedAt: components["schemas"]["IsoTimestamp"] | null;
            steps: components["schemas"]["SyncRefreshStep"][];
            reused: boolean;
        } | {
            /** Format: uuid */
            id: string;
            status: components["schemas"]["SyncRefreshStatus"];
            progressPercent: number;
            phase: components["schemas"]["SyncRefreshPhase"];
            finishedAt: components["schemas"]["IsoTimestamp"] | null;
            hasWarnings: boolean;
            reused: boolean;
        };
        Street: {
            code: number;
            name: string;
            kind: string | null;
        };
        StreetsResponse: {
            items: components["schemas"]["Street"][];
        };
        SubmitShareOrderRequest: {
            items: {
                productCode: number;
                quantity: components["schemas"]["DecimalString"];
            }[];
            notes?: string;
            belowMinimumAccepted?: boolean;
        };
        SubmitShareOrderResponse: {
            /** @constant */
            received: true;
        };
        SyncRefresh: {
            /** Format: uuid */
            id: string;
            status: components["schemas"]["SyncRefreshStatus"];
            requestedAt: components["schemas"]["IsoTimestamp"];
            startedAt: components["schemas"]["IsoTimestamp"] | null;
            finishedAt: components["schemas"]["IsoTimestamp"] | null;
            steps: components["schemas"]["SyncRefreshStep"][];
        };
        SyncRefreshBasic: {
            /** Format: uuid */
            id: string;
            status: components["schemas"]["SyncRefreshStatus"];
            progressPercent: number;
            phase: components["schemas"]["SyncRefreshPhase"];
            finishedAt: components["schemas"]["IsoTimestamp"] | null;
            hasWarnings: boolean;
            reused?: boolean;
        };
        /** @enum {string} */
        SyncRefreshEntity: "configuration" | "sellers" | "customers" | "products" | "productGroups" | "priceTables" | "priceTableVersions" | "listPrices" | "carriers" | "ipiRates" | "openTitles" | "orderStatus";
        /** @enum {string} */
        SyncRefreshPhase: "cadastros" | "precos" | "pedidos" | "concluido";
        /** @enum {string} */
        SyncRefreshStatus: "pending" | "running" | "done";
        SyncRefreshStep: {
            entity: components["schemas"]["SyncRefreshEntity"];
            status: components["schemas"]["SyncRefreshStepStatus"];
            durationMs: number | null;
            reason: string | null;
            lastSuccessAt: components["schemas"]["IsoTimestamp"] | null;
            mobility?: {
                /** @enum {string} */
                kind: "products" | "tops" | "negotiationTypes";
                visible: number;
                hidden: number;
                keptPrevious: boolean;
            }[];
        };
        /** @enum {string} */
        SyncRefreshStepStatus: "pending" | "running" | "ok" | "failed" | "skipped";
        SyncRefreshView: components["schemas"]["SyncRefresh"] | components["schemas"]["SyncRefreshBasic"];
        SyncState: {
            entity: string;
            status: components["schemas"]["SyncStatus"];
            lastSuccessAt: components["schemas"]["IsoTimestamp"] | null;
            lastAttemptAt: components["schemas"]["IsoTimestamp"] | null;
            lastFullReconcileAt: components["schemas"]["IsoTimestamp"] | null;
            rowCount: number | null;
            lastErrorClass: string | null;
            lastErrorMessage: string | null;
        };
        /** @enum {string} */
        SyncStatus: "idle" | "running" | "succeeded" | "failed";
        SyncStatusResponse: {
            dataAsOf: components["schemas"]["IsoTimestamp"] | null;
            referenceVersion: string | null;
        };
        Task: {
            /** Format: uuid */
            id: string;
            /** @enum {string} */
            type: "call" | "visit" | "email" | "whatsapp" | "meeting" | "other";
            title: string;
            description: string | null;
            dueAt: components["schemas"]["IsoTimestamp"];
            reminderLeadMinutes: number | null;
            customerCode: number | null;
            customerName: string | null;
            /** @enum {string} */
            status: "pending" | "completed" | "cancelled";
            completedAt: components["schemas"]["IsoTimestamp"] | null;
            /** Format: uuid */
            assigneeAccountId: string;
            assigneeName: string;
            version: number;
            createdAt: components["schemas"]["IsoTimestamp"];
            updatedAt: components["schemas"]["IsoTimestamp"];
        };
        TasksResponse: {
            items: components["schemas"]["Task"][];
        };
        /** @enum {string} */
        TemplateLineSkipReason: "product_removed" | "product_inactive" | "no_price" | "zero_price" | "product_hidden" | "product_not_sellable";
        TrackingView: {
            orderNumber: number;
            customerName: string;
            /** Format: date */
            orderDate: string;
            itemCount: number;
            invoiceNumber: number | null;
            carrierName: string | null;
            inAnalysis: boolean;
            steps: {
                /** @enum {string} */
                key: "received" | "review" | "separation" | "invoiced";
                label: string;
                /** @enum {string} */
                state: "done" | "current" | "upcoming";
            }[];
            history: {
                label: string;
                at: components["schemas"]["IsoTimestamp"];
            }[];
        };
        UndoCustomerSellerChangeRequest: {
            /** Format: uuid */
            clientRequestId: string;
            customerCodes?: number[];
        };
        UnreadCountResponse: {
            unreadCount: number;
        };
        UnregisterPushDeviceRequest: {
            token: string;
        };
        UpdateCommissionOutsideSellersRequest: {
            sellerCodes: number[];
        };
        UpdateCustomerPriceVersionRequest: {
            versionId: number | null;
            validUntil: string | null;
            expectedVersion: number | null;
        };
        UpdateCustomerRequest: {
            /** Format: uuid */
            clientRequestId: string;
            baseContactVersion?: string;
            phone?: string | null;
            email?: string | null;
            notes?: string | null;
            priceTableCode?: number;
            contacts?: components["schemas"]["CustomerContactInput"][];
            addresses?: components["schemas"]["CustomerAddressInput"][];
        };
        UpdateCustomerResponse: {
            /** Format: uuid */
            updateId: string;
            customerCode: number;
            state: components["schemas"]["CustomerState"];
            sendState: components["schemas"]["CustomerSendState"];
            stateLabel: string;
            reasonCode: components["schemas"]["CustomerReasonCode"] | null;
            reasonMessage: string | null;
            updatedAt: components["schemas"]["IsoTimestamp"];
        };
        UpdateDiscountLimitsRequest: {
            expectedRevision: string;
            limits: components["schemas"]["DiscountLimits"];
        };
        UpdateForceSettingsRequest: {
            maxDaysWithoutSync: number;
            defaultPriceTableCode: number;
        };
        UpdateLearnLesson: {
            title?: string;
            summary?: string;
            durationMinutes?: number | null;
            youtubeUrl?: string | null;
        };
        UpdateLearnModule: {
            /** @enum {string} */
            track?: "seller" | "manager";
            title?: string;
        };
        UpdateMinimumOrderActionRequest: {
            negotiationAction: components["schemas"]["MinimumOrderAction"];
        };
        UpdateMinimumOrderRuleRequest: {
            minimumValue: string;
            action: components["schemas"]["MinimumOrderAction"];
        };
        UpdateSellerDiscountRuleRequest: {
            maxPercent: string;
        };
        UseOrderTemplateRequest: {
            /** Format: uuid */
            clientRequestId: string;
            expectedDataset: components["schemas"]["DatasetIdentity"];
            asQuotation?: boolean;
        };
        UseOrderTemplateResponse: {
            order: components["schemas"]["OrderDetail"];
            skippedLines: components["schemas"]["SkippedTemplateLine"][];
        };
        UsualItemsAvailability: {
            available: boolean;
        };
        /** @enum {string} */
        WaitingSinceSource: "sankhya_request" | "order_time";
    };
    responses: never;
    parameters: never;
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    getCustomerPriceVersion: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                code: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Versão de tabela do cliente */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CustomerPriceVersion"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    updateCustomerPriceVersion: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                code: number;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UpdateCustomerPriceVersionRequest"];
            };
        };
        responses: {
            /** @description Escolha gravada */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CustomerPriceVersion"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Conflito de estado */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    listPriceExceptions: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Exceções de versão de preço */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PriceExceptionsResponse"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getPriceExceptionPrices: {
        parameters: {
            query?: {
                page?: number;
                pageSize?: number;
            };
            header?: never;
            path: {
                versionId: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Preços da versão */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PriceExceptionPricesResponse"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    listCustomerShareLinks: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                code: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Links */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ShareLinksResponse"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    createCustomerShareLink: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                code: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Link criado */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CreateShareLinkResponse"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Conflito de estado */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Muitas tentativas */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    createCustomerUsualShareLink: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                code: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Link criado */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CreateShareLinkResponse"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Conflito de estado */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Muitas tentativas */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getCustomerUsualItems: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                code: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Disponibilidade */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UsualItemsAvailability"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Muitas tentativas */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    revokeShareLink: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Link revogado */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ShareLinkView"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getPublicShareLink: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                token: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Página do cliente */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ShareLinkPage"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Muitas tentativas */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getPublicOrderPreview: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                token: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Documento */
            200: {
                headers: {
                    /** @description no-store */
                    "Cache-Control"?: string;
                    /** @description inline */
                    "Content-Disposition"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/pdf": string;
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Muitas tentativas */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getPublicTracking: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                code: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Acompanhamento do pedido */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TrackingView"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Muitas tentativas */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getPublicShareProductImage: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                token: string;
                code: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Imagem */
            200: {
                headers: {
                    /** @description no-store */
                    "Cache-Control"?: string;
                    /** @description inline */
                    "Content-Disposition"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "image/png": string;
                    "image/jpeg": string;
                    "image/webp": string;
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Muitas tentativas */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Serviço indisponível */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    submitPublicShareOrder: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                token: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SubmitShareOrderRequest"];
            };
        };
        responses: {
            /** @description Pedido recebido */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SubmitShareOrderResponse"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Muitas tentativas */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getHealth: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description API no ar */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HealthResponse"];
                };
            };
        };
    };
    getReady: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Pronta (ready) ou degradada (degraded) */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReadyResponse"];
                };
            };
            /** @description Não pronta (not_ready) */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReadyResponse"];
                };
            };
        };
    };
    login: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["LoginRequest"];
            };
        };
        responses: {
            /** @description Sessão criada */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AuthenticatedSession"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Muitas tentativas */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Serviço indisponível */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    logout: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Sessão encerrada */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getProfilePhoto: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Imagem */
            200: {
                headers: {
                    /** @description Photo version */
                    ETag?: string;
                    /** @description private, max-age (revalidate with If-None-Match) */
                    "Cache-Control"?: string;
                    /** @description inline */
                    "Content-Disposition"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "image/webp": string;
                };
            };
            /** @description Imagem inalterada (If-None-Match) */
            304: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Serviço indisponível */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    putProfilePhoto: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PutProfilePhotoRequest"];
            };
        };
        responses: {
            /** @description Foto salva */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ProfilePhoto"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Muitas tentativas */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Serviço indisponível */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    deleteProfilePhoto: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Foto removida */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Serviço indisponível */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getSession: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Estado da sessão */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionResponse"];
                };
            };
        };
    };
    getConfiguration: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Configuração vigente */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConfigurationResponse"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Serviço indisponível */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getMyDiscountLimits: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Regras de desconto do vendedor */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MyDiscountLimitsResponse"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getDiscountLimits: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Limites de desconto vigentes */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DiscountLimitsResponse"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Conflito de estado */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    updateDiscountLimits: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UpdateDiscountLimitsRequest"];
            };
        };
        responses: {
            /** @description Limites atualizados */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DiscountLimitsResponse"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Conflito de estado */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getForceSettings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Configuração do Force */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ForceSettings"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    updateForceSettings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UpdateForceSettingsRequest"];
            };
        };
        responses: {
            /** @description Configuração salva */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ForceSettings"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getCommissionOutsideSellers: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Lista (vazia por padrão) */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CommissionOutsideSellers"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    updateCommissionOutsideSellers: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UpdateCommissionOutsideSellersRequest"];
            };
        };
        responses: {
            /** @description Lista salva */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CommissionOutsideSellers"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    listSellerDiscountRules: {
        parameters: {
            query?: {
                sellerCode?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Regras de desconto por representante */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SellerDiscountRulesResponse"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    createSellerDiscountRule: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CreateSellerDiscountRuleRequest"];
            };
        };
        responses: {
            /** @description Regra criada */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SellerDiscountRuleRecord"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Conflito de estado */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    updateSellerDiscountRule: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UpdateSellerDiscountRuleRequest"];
            };
        };
        responses: {
            /** @description Regra atualizada */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SellerDiscountRuleRecord"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    deleteSellerDiscountRule: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Regra excluída */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getAppConfig: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Parâmetros do app */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionAppConfig"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getMyMinimumOrder: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Pedido mínimo do usuário */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MyMinimumOrderResponse"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getMinimumOrderSettings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Regras de pedido mínimo */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MinimumOrderSettings"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    updateMinimumOrderAction: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UpdateMinimumOrderActionRequest"];
            };
        };
        responses: {
            /** @description Regras de pedido mínimo */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MinimumOrderSettings"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    createMinimumOrderRule: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CreateMinimumOrderRuleRequest"];
            };
        };
        responses: {
            /** @description Regra criada */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MinimumOrderRuleRecord"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Conflito de estado */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    updateMinimumOrderRule: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UpdateMinimumOrderRuleRequest"];
            };
        };
        responses: {
            /** @description Regra atualizada */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MinimumOrderRuleRecord"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    deleteMinimumOrderRule: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Regra excluída */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    checkServerCode: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Código aceito */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getOrderEntryConfiguration: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Configuração mínima do fluxo de pedido */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrderEntryConfiguration"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Serviço indisponível */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getDashboard: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Indicadores */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DashboardResponse"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getGoals: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Metas e positivação do mês */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GoalsResponse"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getManagementMonth: {
        parameters: {
            query?: {
                month?: string;
                group?: number;
                supervisor?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Painel do mês */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementMonth"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getManagementSeller: {
        parameters: {
            query?: {
                month?: string;
            };
            header?: never;
            path: {
                sellerCode: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Representante */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementSellerDetail"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    exportManagementMonth: {
        parameters: {
            query?: {
                month?: string;
                group?: number;
                supervisor?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Planilha */
            200: {
                headers: {
                    /** @description attachment */
                    "Content-Disposition"?: string;
                    /** @description no-store */
                    "Cache-Control"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": string;
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getManagementCustomers: {
        parameters: {
            query?: {
                month?: string;
                group?: number;
                supervisor?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementCustomers"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    exportManagementCustomers: {
        parameters: {
            query?: {
                month?: string;
                group?: number;
                supervisor?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Planilha */
            200: {
                headers: {
                    /** @description attachment */
                    "Content-Disposition"?: string;
                    /** @description no-store */
                    "Cache-Control"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": string;
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getManagementOutlook: {
        parameters: {
            query?: {
                month?: string;
                group?: number;
                supervisor?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementOutlook"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getManagementOverdue: {
        parameters: {
            query?: {
                month?: string;
                group?: number;
                supervisor?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementOverdue"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getManagementRegionEvolution: {
        parameters: {
            query: {
                month?: string;
                group?: number;
                supervisor?: number;
                uf: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementRegionEvolution"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getOwnerViewAccess: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OwnerViewAccess"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getOwnerView: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OwnerView"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    setOwnerDigest: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SetOwnerDigestRequest"];
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OwnerViewAccess"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    listOwnerViewAccounts: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OwnerViewAccounts"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    setOwnerViewAccess: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                accountId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SetOwnerViewAccessRequest"];
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OwnerViewAccounts"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    setOwnerViewRecipients: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SetOwnerViewRecipientsRequest"];
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OwnerViewAccounts"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getDaysOff: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DaysOff"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    setDayOff: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                day: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SetDayOffRequest"];
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DaysOff"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getManagementRegions: {
        parameters: {
            query?: {
                month?: string;
                group?: number;
                supervisor?: number;
                uf?: string;
                city?: string;
                neighborhood?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementRegions"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    exportManagementRegions: {
        parameters: {
            query?: {
                month?: string;
                group?: number;
                supervisor?: number;
                uf?: string;
                city?: string;
                neighborhood?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Planilha */
            200: {
                headers: {
                    /** @description attachment */
                    "Content-Disposition"?: string;
                    /** @description no-store */
                    "Cache-Control"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": string;
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getManagementCommission: {
        parameters: {
            query?: {
                month?: string;
                group?: number;
                supervisor?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementCommission"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    exportManagementCommission: {
        parameters: {
            query?: {
                month?: string;
                group?: number;
                supervisor?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Planilha */
            200: {
                headers: {
                    /** @description attachment */
                    "Content-Disposition"?: string;
                    /** @description no-store */
                    "Cache-Control"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": string;
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getManagementDetail: {
        parameters: {
            query: {
                card: "invoiced" | "invoicedWeek" | "openOrders" | "previousBalance" | "monthSales" | "newCustomers" | "reactivated" | "atRisk" | "stopped" | "commissionConventional" | "commissionPromo" | "commissionBilling" | "commissionPayable" | "servedCustomers" | "productsSold" | "performance" | "abcA" | "abcB" | "abcC";
                month?: string;
                group?: number;
                supervisor?: number;
                seller?: number;
                scope?: "region";
                period?: "month" | "quarter" | "semester" | "year";
                productGroup?: number;
                productSubgroup?: number;
                customer?: number;
                uf?: string;
                city?: string;
                neighborhood?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementDetail"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getManagementProducts: {
        parameters: {
            query?: {
                month?: string;
                period?: "month" | "quarter" | "semester" | "year";
                productGroup?: number;
                productSubgroup?: number;
                seller?: number;
                customer?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementProducts"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    exportManagementProducts: {
        parameters: {
            query?: {
                month?: string;
                period?: "month" | "quarter" | "semester" | "year";
                productGroup?: number;
                productSubgroup?: number;
                seller?: number;
                customer?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Planilha */
            200: {
                headers: {
                    /** @description attachment */
                    "Content-Disposition"?: string;
                    /** @description no-store */
                    "Cache-Control"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": string;
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getManagementOrderCommission: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementOrderCommission"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    simulateManagementCommission: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CommissionSimulationRequest"];
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CommissionSimulation"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getMyPortfolio: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Minha carteira */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MyPortfolio"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    startSyncRefresh: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Atualização iniciada ou reaproveitada */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["StartSyncRefreshResponse"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getSyncRefresh: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Estado da atualização */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SyncRefreshView"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getSyncStatus: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Horário dos dados */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SyncStatusResponse"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getSyncEvents: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Fluxo de eventos */
            200: {
                headers: {
                    /** @description no-cache */
                    "Cache-Control"?: string;
                    /** @description no */
                    "X-Accel-Buffering"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "text/event-stream": string;
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Muitas tentativas */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Serviço indisponível */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    listSellers: {
        parameters: {
            query?: {
                search?: string;
                active?: "true" | "false";
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Vendedores */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SellersResponse"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    listCustomers: {
        parameters: {
            query?: {
                search?: string;
                sellerCode?: number;
                sellerCodes?: string;
                hasPriceTable?: "true" | "false";
                segment?: components["schemas"]["CustomerSegment"];
                personType?: "F" | "J";
                state?: string;
                city?: string;
                financial?: "overdue";
                situations?: string;
                purchase?: "bought" | "not_bought" | "idle_6m";
                purchaseFrom?: string;
                purchaseTo?: string;
                groupCodes?: string;
                codeFrom?: number;
                codeTo?: number;
                nameContains?: string;
                initial?: string;
                sort?: components["schemas"]["CustomerSort"];
                page?: number;
                pageSize?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Carteira de clientes */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CustomersResponse"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    createCustomer: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CreateCustomerRequest"];
            };
        };
        responses: {
            /** @description Reenvio idempotente: estado registrado */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CreateCustomerResponse"];
                };
            };
            /** @description Cliente criado e confirmado no Sankhya */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CreateCustomerResponse"];
                };
            };
            /** @description Aguardando envio ao Sankhya */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CreateCustomerResponse"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Conflito de estado */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Cadastro de cliente recusado (customer_refused; details.fields mapeia campo -> texto) */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Muitas tentativas */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    listCustomerLetters: {
        parameters: {
            query?: {
                search?: string;
                sellerCode?: number;
                sellerCodes?: string;
                hasPriceTable?: "true" | "false";
                segment?: components["schemas"]["CustomerSegment"];
                personType?: "F" | "J";
                state?: string;
                city?: string;
                financial?: "overdue";
                situations?: string;
                purchase?: "bought" | "not_bought" | "idle_6m";
                purchaseFrom?: string;
                purchaseTo?: string;
                groupCodes?: string;
                codeFrom?: number;
                codeTo?: number;
                nameContains?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Contagem por letra inicial */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CustomerLettersResponse"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getCustomerSegments: {
        parameters: {
            query?: {
                search?: string;
                sellerCode?: number;
                sellerCodes?: string;
                hasPriceTable?: "true" | "false";
                personType?: "F" | "J";
                state?: string;
                city?: string;
                financial?: "overdue";
                situations?: string;
                purchase?: "bought" | "not_bought" | "idle_6m";
                purchaseFrom?: string;
                purchaseTo?: string;
                groupCodes?: string;
                codeFrom?: number;
                codeTo?: number;
                nameContains?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Contagem por segmento */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CustomerSegmentsResponse"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    listCustomerFilterOptions: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Opções de filtro */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CustomerFilterOptions"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    listCustomerRegistrations: {
        parameters: {
            query?: {
                state?: components["schemas"]["CustomerState"];
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Cadastros de clientes feitos pelo Force */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CustomerRegistrationsResponse"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getCustomerRegistration: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                registrationId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Cadastro */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CustomerRegistrationView"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    setCustomerRegistrationSeller: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                registrationId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SetCustomerRegistrationSellerRequest"];
            };
        };
        responses: {
            /** @description Cadastro reenviado */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CustomerRegistrationView"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Conflito de estado */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Cadastro de cliente recusado (customer_refused; details.fields mapeia campo -> texto) */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    changeCustomerSeller: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ChangeCustomerSellerRequest"];
            };
        };
        responses: {
            /** @description Reenvio idempotente ou tudo já confirmado */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CustomerSellerChangeResponse"];
                };
            };
            /** @description Troca registrada; itens pendentes seguem no worker */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CustomerSellerChangeResponse"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Conflito de estado */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Cadastro de cliente recusado (customer_refused; details.fields mapeia campo -> texto) */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getCustomerSellerChange: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                batchId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Estado do lote */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CustomerSellerChangeResponse"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    undoCustomerSellerChange: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                batchId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UndoCustomerSellerChangeRequest"];
            };
        };
        responses: {
            /** @description Reenvio idempotente ou tudo já confirmado */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CustomerSellerChangeResponse"];
                };
            };
            /** @description Desfazer registrado */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CustomerSellerChangeResponse"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Conflito de estado */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getCustomer: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                code: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Cliente */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CustomerDetail"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    updateCustomer: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                code: number;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UpdateCustomerRequest"];
            };
        };
        responses: {
            /** @description Reenvio idempotente: estado registrado */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UpdateCustomerResponse"];
                };
            };
            /** @description Alteração registrada, aguardando envio ao Sankhya */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UpdateCustomerResponse"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Conflito de estado */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Cadastro de cliente recusado (customer_refused; details.fields mapeia campo -> texto) */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getCustomerFinancial: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                code: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Financeiro do cliente */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CustomerFinancial"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getCustomerOrderHabits: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                code: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Hábitos de pedido do cliente */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CustomerOrderHabits"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    listProductGroups: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Grupos de produto */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ProductGroupsResponse"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    listCarriers: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Transportadoras ativas */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CarriersResponse"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    listCities: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Cidades do cadastro do ERP */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CitiesResponse"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    listCustomerPriceTables: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Tabelas de preço do cadastro de cliente */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CustomerPriceTablesResponse"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    listNeighborhoods: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Bairros do cadastro do ERP */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["NeighborhoodsResponse"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    listStreets: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Logradouros do cadastro do ERP */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["StreetsResponse"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    lookupPostalCode: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                cep: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Endereço do CEP (ou found=false) */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PostalCodeLookup"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    lookupCnpj: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                cnpj: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Dados do CNPJ (ou found=false) */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CnpjLookup"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Muitas tentativas */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    listProducts: {
        parameters: {
            query?: {
                search?: string;
                group?: number;
                groups?: string;
                sellable?: "true" | "false";
                customerCode?: number;
                sort?: components["schemas"]["ProductSort"];
                page?: number;
                pageSize?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Produtos */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ProductsResponse"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getProduct: {
        parameters: {
            query?: {
                customerCode?: number;
            };
            header?: never;
            path: {
                code: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Produto */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ProductDetail"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getPriceTablePrices: {
        parameters: {
            query?: {
                page?: number;
                pageSize?: number;
            };
            header?: never;
            path: {
                code: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Preços vigentes da tabela */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PriceTablePricesResponse"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getProductImage: {
        parameters: {
            query?: {
                variant?: components["schemas"]["ProductImageVariant"];
            };
            header?: never;
            path: {
                code: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Imagem */
            200: {
                headers: {
                    /** @description Entity tag derived from the opaque image version */
                    ETag?: string;
                    /** @description private, max-age (revalidate with If-None-Match) */
                    "Cache-Control"?: string;
                    /** @description inline */
                    "Content-Disposition"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "image/png": string;
                    "image/jpeg": string;
                    "image/webp": string;
                };
            };
            /** @description Imagem inalterada (If-None-Match) */
            304: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Serviço indisponível */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    resolveProducts: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ResolveProductsRequest"];
            };
        };
        responses: {
            /** @description Uma resposta por identificador */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ResolveProductsResponse"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    listOrders: {
        parameters: {
            query?: {
                search?: string;
                status?: components["schemas"]["OrderStatus"];
                group?: components["schemas"]["OrderGroup"];
                mine?: "true" | "false";
                customerCode?: number;
                sellerCode?: number;
                sellerCodes?: string;
                from?: string;
                to?: string;
                dateField?: components["schemas"]["OrderDateField"];
                productCodes?: string;
                productMatch?: components["schemas"]["OrderProductMatch"];
                productSearch?: string;
                ids?: string;
                stage?: ("sent_to_force" | "send_error" | "quotation" | "received" | "in_review" | "financial_check" | "in_dispatch" | "in_invoicing" | "invoiced" | "barred") | "awaiting_release";
                statuses?: string;
                stages?: string;
                kind?: "quote" | "order";
                orderNumber?: number;
                invoiceNumber?: number;
                topCodes?: string;
                companyCodes?: string;
                orderNumberFrom?: number;
                orderNumberTo?: number;
                loadOrderFrom?: number;
                loadOrderTo?: number;
                totalFrom?: string;
                totalTo?: string;
                customerName?: string;
                sort?: components["schemas"]["OrderSort"];
                page?: number;
                pageSize?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Pedidos */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrdersResponse"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    createOrder: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CreateOrderRequest"];
            };
        };
        responses: {
            /** @description Reenvio idempotente: pedido original */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrderDetail"];
                };
            };
            /** @description Pedido criado (não enviado) */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrderDetail"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Conflito de estado */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    listOrderFilterOptions: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Opções de filtro */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrderFilterOptions"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getOrder: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Pedido */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrderDetail"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    replaceOrder: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ReplaceOrderRequest"];
            };
        };
        responses: {
            /** @description Pedido atualizado (não enviado) */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrderDetail"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Conflito de estado */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    deleteOrder: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Orçamento ou pedido excluído */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Conflito de estado */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    createOrderPreviewLink: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Link criado */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrderPreviewLink"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Conflito de estado */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Muitas tentativas */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getLearnTracks: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Trilhas */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["LearnTracks"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    setLearnLessonWatched: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SetLearnWatched"];
            };
        };
        responses: {
            /** @description Marca salva */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["LearnWatched"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getLearnVideo: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Vídeo */
            200: {
                headers: {
                    /** @description bytes */
                    "Accept-Ranges"?: string;
                    /** @description Content hash */
                    ETag?: string;
                    [name: string]: unknown;
                };
                content: {
                    "video/mp4": string;
                };
            };
            /** @description Trecho do vídeo */
            206: {
                headers: {
                    /** @description Served interval */
                    "Content-Range"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "video/mp4": string;
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getLearnThumbnail: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Miniatura */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "image/jpeg": string;
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getLearnCaptions: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Legenda */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "text/vtt": string;
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getLearnContent: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Conteúdo */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["LearnContent"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    createLearnModule: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CreateLearnModule"];
            };
        };
        responses: {
            /** @description Conteúdo */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["LearnContent"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    updateLearnModule: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UpdateLearnModule"];
            };
        };
        responses: {
            /** @description Conteúdo */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["LearnContent"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    deleteLearnModule: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Conteúdo */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["LearnContent"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    moveLearnModule: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["MoveLearnItem"];
            };
        };
        responses: {
            /** @description Conteúdo */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["LearnContent"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    createLearnLesson: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CreateLearnLesson"];
            };
        };
        responses: {
            /** @description Conteúdo */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["LearnContent"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    updateLearnLesson: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UpdateLearnLesson"];
            };
        };
        responses: {
            /** @description Conteúdo */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["LearnContent"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    deleteLearnLesson: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Conteúdo */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["LearnContent"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    moveLearnLesson: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["MoveLearnItem"];
            };
        };
        responses: {
            /** @description Conteúdo */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["LearnContent"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    importLearnContent: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ImportLearnContent"];
            };
        };
        responses: {
            /** @description Conteúdo */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["LearnContent"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getMailStatus: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Situação do envio */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MailStatus"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    sendOrderEmail: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SendOrderEmailRequest"];
            };
        };
        responses: {
            /** @description Envio na fila */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrderEmailRequestCreated"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Conflito de estado */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Muitas tentativas */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getOrderEmailRequest: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                requestId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Situação */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrderEmailRequestStatus"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getOrderPriceReview: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Linhas com preço alterado */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrderPriceReview"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    resolveOrderPriceReview: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ResolvePriceReviewRequest"];
            };
        };
        responses: {
            /** @description Pedido atualizado */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrderDetail"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Conflito de estado */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    editOrder: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["EditOrderRequest"];
            };
        };
        responses: {
            /** @description Edição enfileirada; pedido em envio */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrderDetail"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Conflito de estado */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    convertQuote: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ConvertQuoteRequest"];
            };
        };
        responses: {
            /** @description Orçamento convertido em pedido */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrderDetail"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Conflito de estado */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    submitOrder: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Pedido enviado para aprovação de desconto */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrderDetail"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Envio ao ERP aguardando conclusão da integração segura */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErpSubmissionDisabledError"];
                };
            };
        };
    };
    verifyOrderDelivery: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Pedido com a verificação solicitada */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrderDetail"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Muitas tentativas */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    refreshOrder: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Pedido de atualização registrado */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrderRefreshAccepted"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    listApprovals: {
        parameters: {
            query?: {
                page?: number;
                pageSize?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Solicitações pendentes */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApprovalQueueResponse"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    approveApproval: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ApproveApprovalRequest"];
            };
        };
        responses: {
            /** @description Pedido aprovado */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrderDetail"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Conflito de estado */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    rejectApproval: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RejectApprovalRequest"];
            };
        };
        responses: {
            /** @description Pedido reprovado */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrderDetail"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Conflito de estado */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    listReleaseQueue: {
        parameters: {
            query?: {
                page?: number;
                pageSize?: number;
                sector?: string;
                sellerCode?: number;
                sellerCodes?: string;
                assignedUserCode?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Pedidos aguardando liberação */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReleaseQueueResponse"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getReleaseQueueCount: {
        parameters: {
            query?: {
                sector?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Contagem por setor */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReleaseQueueCountResponse"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    repeatLastOrder: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                code: number;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RepeatLastOrderRequest"];
            };
        };
        responses: {
            /** @description Reenvio idempotente: pedido original */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RepeatLastOrderResponse"];
                };
            };
            /** @description Pedido não enviado criado a partir do último pedido */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RepeatLastOrderResponse"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Conflito de estado */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    duplicateAsOrder: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["DuplicateAsOrderRequest"];
            };
        };
        responses: {
            /** @description Reenvio idempotente: pedido original */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RepeatLastOrderResponse"];
                };
            };
            /** @description Pedido não enviado criado a partir do orçamento */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RepeatLastOrderResponse"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Conflito de estado */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    listOrderTemplates: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                code: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Modelos do cliente */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrderTemplatesResponse"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    createOrderTemplate: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                code: number;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CreateOrderTemplateRequest"];
            };
        };
        responses: {
            /** @description Reenvio idempotente: modelo original */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrderTemplateDetail"];
                };
            };
            /** @description Modelo criado */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrderTemplateDetail"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Conflito de estado */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getOrderTemplate: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Modelo */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrderTemplateDetail"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    replaceOrderTemplate: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ReplaceOrderTemplateRequest"];
            };
        };
        responses: {
            /** @description Modelo atualizado */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrderTemplateDetail"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Conflito de estado */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    deleteOrderTemplate: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Modelo removido */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    useOrderTemplate: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UseOrderTemplateRequest"];
            };
        };
        responses: {
            /** @description Reenvio idempotente: pedido original */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UseOrderTemplateResponse"];
                };
            };
            /** @description Pedido não enviado criado a partir do modelo */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UseOrderTemplateResponse"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Conflito de estado */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    listTasks: {
        parameters: {
            query?: {
                status?: "pending" | "completed" | "cancelled";
                customerCode?: number;
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Tarefas */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TasksResponse"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    createTask: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CreateTaskRequest"];
            };
        };
        responses: {
            /** @description Reenvio idempotente: tarefa original */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Task"];
                };
            };
            /** @description Tarefa criada */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Task"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Conflito de estado */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    completeTask: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CompleteTaskRequest"];
            };
        };
        responses: {
            /** @description Tarefa concluída */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Task"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Conflito de estado */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    cancelTask: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Tarefa cancelada */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Task"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Conflito de estado */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    listNotifications: {
        parameters: {
            query?: {
                unreadOnly?: "true" | "false";
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Notificações */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["NotificationsResponse"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    markNotificationsRead: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["MarkNotificationsReadRequest"];
            };
        };
        responses: {
            /** @description Contagem de não lidas */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UnreadCountResponse"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    registerPushDevice: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RegisterPushDeviceRequest"];
            };
        };
        responses: {
            /** @description Aparelho registrado */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    unregisterPushDevice: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UnregisterPushDeviceRequest"];
            };
        };
        responses: {
            /** @description Aparelho removido */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    getOrderImportTemplate: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Modelo .xlsx */
            200: {
                headers: {
                    /** @description attachment */
                    "Content-Disposition"?: string;
                    /** @description no-store */
                    "Cache-Control"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": string;
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    previewImport: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ImportPreviewRequest"];
            };
        };
        responses: {
            /** @description Pré-visualização */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ImportPreview"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    confirmImport: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ImportConfirmRequest"];
            };
        };
        responses: {
            /** @description Resultado da importação */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ImportResult"];
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Recurso não encontrado (ou fora do escopo do usuário) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Conflito de estado */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Muitas tentativas */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    exportCustomers: {
        parameters: {
            query?: {
                format?: components["schemas"]["ExportFormat"];
                search?: string;
                sellerCode?: number;
                sellerCodes?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Planilha */
            200: {
                headers: {
                    /** @description attachment */
                    "Content-Disposition"?: string;
                    /** @description no-store */
                    "Cache-Control"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "text/csv": string;
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": string;
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    exportOrders: {
        parameters: {
            query?: {
                format?: components["schemas"]["ExportFormat"];
                search?: string;
                customerCode?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Planilha */
            200: {
                headers: {
                    /** @description attachment */
                    "Content-Disposition"?: string;
                    /** @description no-store */
                    "Cache-Control"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "text/csv": string;
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": string;
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
    exportProducts: {
        parameters: {
            query?: {
                format?: components["schemas"]["ExportFormat"];
                search?: string;
                group?: number;
                groups?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Planilha */
            200: {
                headers: {
                    /** @description attachment */
                    "Content-Disposition"?: string;
                    /** @description no-store */
                    "Cache-Control"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "text/csv": string;
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": string;
                };
            };
            /** @description Requisição inválida (validation_failed) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Não autenticado */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
            /** @description Sem permissão para este recurso */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiError"];
                };
            };
        };
    };
}
