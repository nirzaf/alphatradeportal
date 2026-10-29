# Frontend API transport inventory

Use this document to see, endpoint by endpoint, which response shape each frontend
transport uses, where generated types own the mapping, and which OpenAPI gaps are
intentional. Route semantics are owned by the [API guide](../API.md).

> **Status:** Current endpoint-by-endpoint ownership inventory
> **Last code audit:** 2026-09-03
> **Authority:** `docs/openapi.json`, `packages/shared/src/api/generated.ts`, and the API modules named below

This inventory separates HTTP wire contracts from intentional frontend view
models. It prevents a handwritten UI type from being passed directly to
`request<T>` when OpenAPI already owns a different serialized shape.

Group 1 adds the access/security/session contracts described in
[API](../API.md) and tracked in [Access control](../ACCESS_CONTROL.md). Shared security transport now lives in `packages/shared/src/api/access.ts`,
Admin assignment/lifecycle in `admin-frontend/src/api/staff.ts`, and role
management in `super-admin-frontend/src/api/access.ts`. Owning
clients must use the existing authenticated transport, principal/cache fencing
and generated contract workflow. Concurrent client/UI work is not acceptance
evidence; do not infer browser or cross-subdomain behavior from this inventory.

## Classification

- **A — generated directly:** the generated OpenAPI response is the value used
  by the consumer.
- **B — generated then mapped:** `request<T>` uses the generated wire type and
  an explicit mapper produces a named UI model, including decimal conversion or
  nullable/default normalization.
- **C — duplicated transport:** a handwritten response duplicates a concrete
  OpenAPI schema. No audited boundary remains in this category.
- **D — intentional UI/file model:** the handwritten type represents browser
  behavior or a consumer model rather than JSON transport.
- **E — OpenAPI gap:** the route currently exposes an unstructured object,
  missing response schema, or file body; a more precise generated JSON response
  does not exist.

Filters, local form state, confirmation state, and other non-response view
models are category D and are not repeated in every row.

## Admin frontend

| API functions or route group                                                                                              | Classification | Transport owner and disposition                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `getBusinessContent`, `saveBusinessContent`, `broadcastPromo`, `getPromoBroadcastJob`                                     | E              | Admin business-content responses are unstructured objects in OpenAPI; the allowlisted editor and campaign UI models remain handwritten.                                                                        |
| `getBuyers`                                                                                                               | B              | `BuyerListResponse` is mapped to `AdminBuyerListResponse`; decimal `spend`, optional district/type, `lastActive`, and `nextPage` are normalized once at the API boundary.                                      |
| `updateBuyerStatus`                                                                                                       | A              | `BuyerStatusUpdate` and the generated operation response own the request and response.                                                                                                                         |
| `bulkImportProducts`                                                                                                      | A              | `BulkMutationResponse` owns the response.                                                                                                                                                                      |
| `uploadProductImage`, `uploadProductImages`                                                                               | B              | `UploadResponse` and `StagedUploadOut` own the wire shape; the mapper materializes the response-model `ok` default.                                                                                            |
| Admin product CRUD, SKU availability, staged-upload release, product image-enhancement reads/mutations, and category CRUD | E              | These routes currently publish unstructured object/array responses. `AdminProductDetail`, `ProductImageAsset`, and `ProductCategory` remain intentional consumer models until concrete response schemas exist. |
| `listMediaAssets`, `uploadMediaFiles`, `getMediaAsset`, `updateMediaAsset`, `enhanceMediaAsset`, `reviewMediaEnhancement` | B              | `MediaListResponse`, `MediaUploadResponse`, and `MediaAssetOut` are mapped to stable Admin media view models with explicit nullable/default handling.                                                          |
| `syncCatalogMedia`                                                                                                        | A              | `MediaSyncResponse` is used directly.                                                                                                                                                                          |
| `deleteMediaAsset`                                                                                                        | E              | The delete response is an unstructured object in OpenAPI.                                                                                                                                                      |
| `listAdminOrders`                                                                                                         | E              | The route response is unstructured. Its bounded compatibility parser intentionally accepts the current and legacy list aliases before producing `AdminOrderListResponse`.                                      |
| `getAdminOrder`                                                                                                           | B              | `OrderDetailOut` uses the shared generated-wire mapper to convert Decimal strings and nullable fields into `OrderDetail`.                                                                                      |
| Admin approve/reject/alter/status/fulfilment/shipment mutations                                                           | E              | Request schemas are concrete, but the successful responses are unstructured objects; existing narrow consumer results remain handwritten.                                                                      |

## Buyer frontend and shared package

| API functions or route group                                                              | Classification | Transport owner and disposition                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------------------------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `submitOrder`                                                                             | A              | `OrderCreateResponse` is used directly, preserving serialized `total` and generated price-warning fields.                                                                                                                                                                                                                                                                       |
| `getMyOrders`, `getOrderDetail`                                                           | B              | `OrderListResponse` and `OrderDetailOut` are mapped to numeric buyer view models; Admin and Buyer share the detail mapper.                                                                                                                                                                                                                                                      |
| `cancelMyOrder`                                                                           | E              | The cancellation response is unstructured in OpenAPI.                                                                                                                                                                                                                                                                                                                           |
| `getInvoicePdf`                                                                           | D              | `requestFile` owns the browser `Blob`/filename result; the response is not JSON.                                                                                                                                                                                                                                                                                                |
| `getCatalogPage`                                                                          | B              | `CatalogPageResponse` and `CatalogProduct` are mapped to numeric `Product` values and validated facet records before React receives them.                                                                                                                                                                                                                                       |
| `getCatalogProduct`                                                                       | E              | The product-detail response is an unstructured object in OpenAPI; the existing product view model remains handwritten.                                                                                                                                                                                                                                                          |
| `sendCatalogAnalytics`                                                                    | A              | `CatalogAnalyticsBatch`, `CatalogAnalyticsEventIn`, and `CatalogAnalyticsAccepted` own the boundary.                                                                                                                                                                                                                                                                            |
| `getMe`, `updateProfile`                                                                  | B              | `UserOut` is mapped to the authenticated `User` model with explicit defaults and a fail-closed role discriminator.                                                                                                                                                                                                                                                              |
| `getOnboardingStatus`, `createOnboardingProfile`                                          | A              | `OnboardingStatus`, `OnboardingProfile`, and `ProfileUpdate` own the boundary.                                                                                                                                                                                                                                                                                                  |
| `getNotifications`                                                                        | B              | `NotificationListResponse` and `NotificationOut` are mapped to required UI defaults and nullable fields.                                                                                                                                                                                                                                                                        |
| `markNotificationRead`                                                                    | A              | The generated operation response owns the boundary.                                                                                                                                                                                                                                                                                                                             |
| `GET /api/v1/notifications/stream` (`notification-stream.ts`, `notification-realtime.ts`) | D              | The route is declared `include_in_schema=False` on `stream_notifications` in `backend/app/modules/notifications/router.py` because it returns `text/event-stream`, so no generated JSON type exists or should exist. `SseParser` and `consumeNotificationStream` own the chunk-safe browser transport, and `startNotificationRealtime` owns reconnection and the REST fallback. |
| `getPortalData`, `getBuyerDashboard`, `getAdminRetention`                                 | B              | `PortalResponse`, `BuyerDashboardResponse`, and `AdminRetentionResponse` are mapped to numeric portal/order/retention/stat models.                                                                                                                                                                                                                                              |
| Public `getBusinessContent`                                                               | E              | The route has no JSON response schema in OpenAPI; the public content view model remains handwritten.                                                                                                                                                                                                                                                                            |
| Buyer/Admin feedback submission                                                           | A/D            | `FeedbackSubmissionOut` owns the JSON response. `FeedbackSubmission` and `FeedbackArtifacts` remain intentional form/blob models.                                                                                                                                                                                                                                               |

## Super Admin frontend

| API functions or route group                                                                                     | Classification | Transport owner and disposition                                                                                                                            |
| ---------------------------------------------------------------------------------------------------------------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`                                                                                                          | B              | `SuperAdminUserList` is mapped to `ManagedUser`; this already-correct boundary was preserved.                                                              |
| `audit`, `orders`, `health`, `settings`                                                                          | E              | Successful responses are unstructured objects in OpenAPI; audited cockpit consumer models remain handwritten.                                              |
| `imageEnhancementUsage`, `communicationUsage`, `cockpitSummary`                                                  | A              | Their concrete generated response schemas are used directly.                                                                                               |
| `imageEnhancementAudit`, `mailTransactions`, `databaseRecords`, `logs`, `recoverySummary`                        | B              | Concrete generated list/item schemas are mapped only where the UI requires materialized nullable/default fields or safer unknown-value handling.           |
| `databaseEntities`, `logSources`, `recoveryPoints`, `recoveryJobs`, `recoveryJob`                                | A              | Concrete generated response schemas are used directly.                                                                                                     |
| Feedback list/detail/update                                                                                      | A              | `FeedbackListOut`, `FeedbackDetail`, `FeedbackUpdateIn`, and attachment metadata schemas own the JSON boundary.                                            |
| `logTrace`                                                                                                       | E              | The correlation-trace route has no generated JSON response schema.                                                                                         |
| User, role, status, session, order override, settings, outbox, image reprocess, and recovery-operation mutations | E              | Successful responses are unstructured or absent in OpenAPI. Existing narrow consumer results remain handwritten; request confirmation models are UI state. |
| Audit/log exports and feedback attachment download                                                               | D/E            | Browser file download behavior is intentional; OpenAPI does not provide a concrete JSON response.                                                          |

## Enforcement and residual work

`pnpm run check:api-contract` proves generated output matches the checked-in
OpenAPI document. Frontend typechecks and mapper regression tests prove each
category A/B boundary compiles and preserves expected serialization behavior.

Category E is an explicit backend-schema backlog, not permission to invent a
generated type. When one of those routes gains a concrete response model,
reclassify it independently and add a mapper only if the UI shape genuinely
differs.
