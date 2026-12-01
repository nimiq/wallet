# Hub merge plan

- **Status:** plan, not started. Starts after the [Vue 3 migration](./vue3-migration.md) is released.
- **Baseline:** Wallet `claude/vue3-phase0` at `617a8ae7`, Hub `20df7759` (v2.6.0 line, `@nimiq/hub-api` 1.17.0),
  Keyguard with `@nimiq/keyguard-client` 1.12.0. File references are relative to the respective repository.
- **Goal:** the Wallet becomes the source of truth for a user's accounts and talks to the Keyguard directly. It also
  serves the popup/redirect interface for third-party apps. The Hub app is decommissioned; `hub.nimiq.com` only keeps a
  small static bundle for backward compatibility.

## Summary

Today every request passes through three origins: Wallet → Hub → Keyguard. The Hub stores which accounts exist (ids,
labels, addresses, derivation paths, Keyguard `keyId`s), offers the UI for onboarding, checkout, cashlinks and Ledger,
and for most other requests only looks up `keyId` and paths before redirecting to the Keyguard.

After the merge:

1. **Account data** lives in the Wallet's storage, including the fields that never left the Hub so far.
2. **The Wallet's own flows** open the Keyguard directly in a popup (or by redirect in redirect mode). UI that the Hub
   showed before or after the Keyguard (onboarding choice, address detection, identicon selection, rename, Ledger)
   becomes native Wallet UI.
3. **Third-party requests** are served by a second, small entry point of the Wallet build (the "request app"), which
   replaces the Hub's popup interface. `@nimiq/hub-api` 2 points to it.
4. **Old `@nimiq/hub-api` 1.x clients** keep working through a static bridge page on `hub.nimiq.com`.
5. **Ledger** support moves into the Wallet (`@nimiq/ledger-api`, connect UI, all Ledger flows).

The work is sequenced as an incremental strangler: the Hub stays the source of truth while the Wallet mirrors its data
and takes over signing flows one by one; a single cutover release then switches the source of truth, the account
management flows and the `hub.nimiq.com` deployment.

## Decisions

Taken with Sören on 2026-11-30:

| Topic                    | Decision                                                                                                                                                                             |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `hub.nimiq.com`          | Keeps a static JS bridge for old clients (plus cashlink link forwarding and a data export page). No storage writes, no Keyguard access.                                              |
| Wallet's own flows       | Direct Keyguard popup from the Wallet main window, on the Keyguard's loading screen; request and response by `postMessage`. Top-level redirect stays for the existing redirect mode. |
| Scope cuts               | Multi-currency checkout (v2: BTC/ETH/external cards, `CheckoutServerApi`) and the legacy account migration flow (`Migrate.vue`) are **not** ported.                                  |
| Sequencing               | Incremental strangler with one cutover release.                                                                                                                                      |
| First-party API users    | Besides the Wallet only the nimiq.com gift cards (cashlinks with `returnLink`). The Hub iframe API (`list`, `cashlinks`, `addBtcAddresses`) and privileged requests are not carried. |
| Client package           | `@nimiq/hub-api` gets a new major version that targets the Wallet. 1.x keeps working through the bridge.                                                                             |
| Keyguard secret hand-off | The Keyguard popup shares the temporary secrets (import entropy, swap keys) with the Keyguard iframe in the Wallet tab via `BroadcastChannel`. No cookies where avoidable.           |

Calls made while writing this plan (open to correction) are marked "(proposal)".

## Current state

```
Wallet (wallet.nimiq.com)          Hub (hub.nimiq.com)                    Keyguard (keyguard.nimiq.com)
  Pinia stores in IndexedDB          IndexedDB nimiq-hub: accounts, salt    IndexedDB nimiq-keyguard: keys
  no keyId, no paths                 IndexedDB nimiq-cashlinks (secrets)    allows exactly one caller origin
        │  popup + postMessage         │  redirect in the popup tab           ▲
        ├─────────────────────────────►├──────────────────────────────────────┤
        │  hidden iframe: list()       │  hidden iframe: deriveAddresses,     │
        └─────────────────────────────►└──── signSwapTransactions ────────────┘
```

### What the Hub does

59 views (12.7k lines), 20 components (4.1k), `src/lib` (8.5k), Vue 2.7 class components with Vuex.

| Group                | Request types                                                                                                                                    | Hub-side logic                                                                                                                              |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Pass-through signing | sign-transaction, sign-staking, sign-polygon-transaction, sign-btc-transaction, sign-message, multisig (2), export, change-password, refund-swap | Looks up `keyId`, key paths and labels in its store, redirects to the Keyguard, returns the result. BTC: Electrum sync if a path is unknown |
| Account management   | onboard, signup, login, logout, add-address, rename, add-vesting-contract, activate-bitcoin, activate-polygon                                    | Own UI and store updates; login scans the chain for used addresses (`WalletInfoCollector`)                                                  |
| Swaps                | setup-swap                                                                                                                                       | Resolves paths, Keyguard `sign-swap`, then Fastspot confirm, OASIS, HTLC validation and signing in the Keyguard's swap iframe               |
| Third-party UI       | checkout, choose-address, connect-account, create-/manage-cashlink                                                                               | Full own UI, network access (balances, relay), cashlink store                                                                               |
| Ledger variants      | signup, add-address, sign-transaction/-staking, sign-message, sign-btc-transaction, activate-bitcoin, setup-swap, refund-swap, logout            | Own confirmation UI with `LedgerUi.vue` (878 lines) and `@nimiq/ledger-api`; `LedgerSwapProxy.ts` for swaps                                 |
| Separate pages       | `/cashlink/#…` (claim, no Keyguard), `/iframe.html`, `hubexport`                                                                                 | Cashlink claiming signs with the cashlink's own secret                                                                                      |
| Dropped by decision  | checkout v2 cards, migrate                                                                                                                       |                                                                                                                                             |

Access rules (`src/lib/RpcApi.ts:43-100`): third parties may call checkout, sign-transaction, sign-staking,
sign-message, choose-address, create-/manage-cashlink, connect-account and sign-polygon-transaction; the two multisig
requests need a per-origin permission granted by connect-account; everything else is limited to
`Config.privilegedOrigins`.

### Findings that shape the plan

1. **The Wallet lacks data.** It never receives `keyId`, derivation paths, `permissions`, `keyMissing`, the BTC xpub,
   cashlink secrets or the Ledger swap proxy salt. These exist only in the Hub's storage (`src/lib/WalletInfo.ts:330`,
   `src/lib/CashlinkStore.ts`, localStorage `ledger-swap-proxy-salt`).
2. **Account ids cannot be recomputed.** `accountId` is derived from `keyId` and a random per-browser salt
   (`src/lib/WalletStore.ts:35-60`). The Wallet keys settings and KYC data by `accountId`, so ids and the salt must be
   copied.
3. **The Keyguard supports redirect and iframe requests only,** and accepts a single caller origin
   (`CONFIG.ALLOWED_ORIGIN`, checked for top-level and iframe requests alike). For redirects, the caller is taken from
   `document.referrer`, and the `returnURL` must be on the same origin. A top-level page only takes its request from
   the URL and answers by navigating to that `returnURL` (`src/lib/RpcServer.es.js:170`); without a URL request it
   shows an error page (`src/common.js:115`). The bundled `RpcServer` does handle `postMessage` requests (message
   listener, `ping`, origin check on the message, reply to its source), but only the iframes use that.
4. **Temporary secrets are handed over via `sessionStorage`.** After `import`, the Keyguard page leaves the entropy
   in `sessionStorage` for its iframe's `deriveAddresses` (`src/request/import/Import.js:238`,
   `src/request/iframe/IFrameApi.js:35`); `sign-swap` does the same for the swap iframe. `sessionStorage` is per tab,
   so this only works because Hub and Keyguard share the popup tab.
5. **Old clients pin the Hub origin.** `@nimiq/rpc` clients post requests to the popup with target origin
   `https://hub.nimiq.com` and only accept replies from it; redirect clients only accept a response when
   `document.referrer` is the Hub origin. A server-side redirect of `hub.nimiq.com` therefore cannot serve them. Only
   cashlink links (`/cashlink/#…`) survive a plain HTTP redirect, as browsers keep the fragment.
6. **Safari/iOS:** the Hub iframe cannot read IndexedDB there and falls back to a cookie that contains neither
   `keyId` nor paths (`src/lib/CookieJar.ts`). Migration needs a top-level visit of the Hub origin on these browsers.
7. **Wallet storage has no cross-tab sync** (`src/storage.ts`, last writer wins). This becomes a correctness issue
   once the request app (another tab on the same origin) writes account data.
8. **The Wallet has no Ledger code** (only `AccountType.LEDGER` checks) and no handlers for most redirect responses
   (`src/hub.ts:117-210` covers 7 request types).

## Target architecture

```
Wallet main window (wallet.nimiq.com)                         Keyguard
  account store = source of truth                               ▲   ▲
  native onboarding / account management / Ledger UI            │   │ hidden iframes (list, deriveAddresses,
  src/keyguard.ts ── popup ────────────────────────────────────►┘   │ signSwapTransactions)
        ▲   └─ request and result via postMessage ◄─────────────────┘
        │
Request app (wallet.nimiq.com/request/, second entry)  ── redirect in its own tab ──► Keyguard
        ▲ popup/redirect (hub-api 2)        ▲ forwarded request
third-party app                       hub.nimiq.com bridge ◄── popup/redirect (hub-api 1.x) ── third-party app
```

### 1. Account data in the Wallet

Extend the existing stores instead of adding a parallel one (proposal):

| Data                                            | Target                                                                                     |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `keyId`, `keyMissing`, `permissions`, `btcXPub` | `AccountInfo` (`src/stores/Account.ts`)                                                    |
| NIM address path                                | `AddressInfo` (`src/stores/Address.ts`)                                                    |
| BTC address paths                               | derived from the xpub path and the array index (as in the Hub); addresses derived locally  |
| Polygon address path                            | `PolygonAddress` store                                                                     |
| Vesting/HTLC contract details                   | already in `AddressInfo`; verify nothing is lost                                           |
| Cashlinks incl. secrets                         | own persisted store (replaces `hubCashlinks` in the Proxy store)                           |
| Id salt, Ledger swap proxy salt                 | Wallet storage; new ids are derived like `WalletStore.deriveId`                            |
| `uid` (Fastspot limits)                         | computed in the Wallet: `sha256("Nimiq UID: ${keyId} ${firstAddress}")` (`src/lib/Uid.ts`) |

Also needed:

- **Cross-tab consistency** for the account-related stores, as the request app and other Wallet tabs write them
  (proposal: a revision per store and a `BroadcastChannel` that makes other tabs re-read).
- **Key check:** the Keyguard iframe's `list` replaces the Hub's `ACCOUNTS_LOST` / `keyMissing` detection.
- The Hub's account cookie (`w`), `CookieJar`, `CookieDecoder` and the cookie space checks go away: nothing reads
  account data from an iframe anymore. The Keyguard keeps its own key cookie for Safari.

### 2. Keyguard access from the Wallet

A new `src/keyguard.ts` replaces `src/hub.ts`. Every flow is written as a pair of **request builder** (collects
everything the Keyguard needs from the stores) and **result handler** (store updates, broadcast). Both transports use
the same pairs, and the handler's context must be serializable so it survives a redirect.

- **Popup (default):** the Wallet opens the popup directly on the Keyguard's request page, in the click handler,
  without a request in the URL. The page shows the Keyguard's own loading screen. The main window pings the popup
  until the Keyguard answers, then sends the request by `postMessage` with the Keyguard origin as target origin.
  The Keyguard identifies the caller by the origin of that message and posts `{id, status, result}` back to the
  same window. The main window only accepts messages from the Keyguard origin and from the popup it opened, matches
  the id with its pending request and closes the popup; a popup closed without a response counts as cancel. This is
  the protocol of today's Hub popup (`PostMessageRpcClient` of `@nimiq/rpc`). The request may be sent any time
  after the popup opened, so flows that collect request data asynchronously need no placeholder page: the user sees
  the Keyguard's loading screen until the request arrives. No Wallet page is loaded in the popup, no request data
  is in its URL, and the referrer plays no role. This needs the Keyguard's popup requests
  ([Keyguard changes](#7-keyguard-changes)) and a new request behavior in `@nimiq/keyguard-client`. The popup must
  not be opened with `noopener`, and neither side may send a `Cross-Origin-Opener-Policy` that cuts `window.opener`
  (none does today, see [Keyguard changes](#7-keyguard-changes)).
- **Redirect mode** (setting, Samsung Internet): the Wallet tab navigates to the Keyguard and back with the existing
  redirect behavior. On load, the Wallet dispatches the response to the result handler; unlike today, this must work
  for every request type the mode offers. Swaps stay disabled in redirect mode, as today (proposal). Login works
  there without the cross-tab hand-off, as the Keyguard page and the Wallet's Keyguard iframe share the tab.
- **Iframes:** the main window embeds the Keyguard iframe (`list`, `deriveAddresses`, `releaseKey`) and the swap
  iframe (`signSwapTransactions`).
- **Signer abstraction (proposal):** flows call a signer chosen by `account.type`, with a Keyguard and a Ledger
  implementation, instead of the Hub's separate `*-ledger` routes.

### 3. Request app (third-party interface)

A second Vite entry, served under `/request/` (proposal), that shares stores, components, i18n, config, the Keyguard
and Ledger code with the Wallet but not its shell. It runs an `@nimiq/rpc` server like the Hub's `RpcApi`:

- **Requests:** checkout (NIM, v1 semantics), sign-transaction, sign-staking, sign-message, choose-address,
  create-cashlink, manage-cashlink, connect-account, sign-polygon-transaction, create-multisig-commitments,
  sign-multisig-transaction. Onboarding (create, login, Ledger) stays available as a sub-step when the user has no
  account. Checkout v2 requests are rejected with a clear error.
- **Access rules:** as in the Hub. The privileged origin list shrinks to the gift cards (`returnLink`). Requests
  forwarded by the bridge carry the original caller's origin, which is only trusted if the referrer is the bridge
  origin.
- **Keyguard:** by redirect in the request app's own tab, as the Hub does today. `sessionStorage` hand-offs work
  unchanged there.
- **Ledger:** sign-transaction, sign-staking, sign-message, checkout and cashlink creation with Ledger accounts.
- **Components to port** from `@nimiq/vue-components`: `AccountSelector`, `AccountList`, `AccountRing`,
  `PaymentInfoLine` (the Wallet already has the others the Hub uses).

Flows the Wallet and third parties share (cashlink creation and management, onboarding, Ledger signing) are
implemented once as components and used by both entries.

### 4. Native Wallet flows

| Hub request                  | In the Wallet                                                                                                                                                                         |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| onboard                      | Native onboarding page (create / login / Ledger). Also the first-run screen, which provides the click needed to open a popup                                                          |
| signup                       | Keyguard `create` → build the account from the result (default labels: port `LabelingMachine`)                                                                                        |
| login                        | Keyguard `import` → popup closes → main window scans for used addresses with its existing network client, deriving batches via the Keyguard iframe → `releaseKey`                     |
| add-address                  | Keyguard `derive-address` → identicon selection in a Wallet modal                                                                                                                     |
| rename, add-vesting-contract | Wallet modals, no Keyguard                                                                                                                                                            |
| logout                       | Keyguard `remove-key` (Ledger: confirmation modal) → existing store cleanup                                                                                                           |
| export, change-password      | Keyguard request → update flags. Handle `GOTO_RESET_PASSWORD` and `GOTO_CREATE`                                                                                                       |
| activate-bitcoin / -polygon  | Keyguard `derive-btc-xpub` / `derive-polygon-address` → derive and store addresses locally                                                                                            |
| add-btc-addresses (iframe)   | Local derivation from the stored xpub                                                                                                                                                 |
| sign-\* and refund-swap      | Request builder adds `keyId`, paths and labels from the stores                                                                                                                        |
| setup-swap                   | Keyguard `sign-swap`, then the logic of `SetupSwapSuccess.vue` (Fastspot confirm, OASIS, HTLC validation, swap iframe signing) in the Wallet's swap code; adapt the KYC handler entry |
| create-/manage-cashlink      | Wallet modals built from the shared cashlink components                                                                                                                               |
| `/cashlink/#…` claim page    | Wallet route `/cashlink/` (proposal), claiming into the active account; without accounts it leads into the native onboarding first                                                    |
| list, cashlinks (iframe)     | Not needed, the Wallet owns the data                                                                                                                                                  |

### 5. Ledger

- Add `@nimiq/ledger-api` 4 as a lazily loaded chunk, including the Hub's three patches (`patches/`:
  `@nimiq/ledger-api`, `@ledgerhq/hw-app-btc`, `@ledgerhq/hw-transport`).
- Port `LedgerUi.vue` and the Ledger flows: connect and address detection, add address, NIM and staking
  transactions, messages, BTC transactions (input transactions via Electrum), BTC activation, swaps with
  `LedgerSwapProxy`, swap refunds, logout.
- In the Wallet, Ledger flows run inline in the main window (no popup). The Hub's Ledger views carry their own
  transaction confirmation UI (the Keyguard is not involved); port them first, simplify later.
- Unchanged limits: no Polygon, export or password change for Ledger accounts; no EUR/OASIS redeem in Ledger swaps.

### 6. Bridge on `hub.nimiq.com`

A static, dependency-free bundle built from the Wallet repository (proposal), so the protocol lives in one place:

- **Popup requests (1.x):** the page answers the client's ping from the Hub origin, receives the request by
  `postMessage`, remembers `{id, caller origin}` in `sessionStorage` and navigates the popup to the request app with
  the request and the caller origin in the URL fragment. The request app replies by redirecting back to the bridge,
  which posts the response to `window.opener` with the remembered origin as target.
- **Redirect requests (1.x):** the same, but the bridge validates the `returnURL` against the referrer as
  `@nimiq/rpc` does, and finally navigates to the original `returnURL` by script, so the client sees the Hub origin
  as referrer. `http-post` responses are sent as a form post.
- **Unsupported requests** (privileged ones, checkout v2, iframe methods): answered with an error directly. Requests
  from old cached Wallet builds get a prompt to reload the Wallet.
- **`/cashlink/…`:** HTTP redirect to the Wallet's cashlink route.
- **Export page:** see [Data migration](#data-migration).

The bridge asserts the caller's origin towards the Wallet and is therefore security-critical: keep it minimal, give
it a strict CSP, and protect its deployment like the Wallet's. The request app must not set a
`Cross-Origin-Opener-Policy` that cuts `window.opener`.

### 7. Keyguard changes

1. Allowed origins become a list: Hub and Wallet during the transition, Wallet only afterwards
   (`src/config/config.*.js`, the bundled `RpcServer`, `tools/distValidator.js`, the client's default endpoint).
2. `frame-ancestors` for `/request/iframe/` and `/request/swap-iframe/` must include the Wallet origin. Deployed
   headers on 2026-11-30: mainnet lists the Wallet for both paths; testnet lists it for `/request/iframe/` only.
3. **Popup requests:** a request page that is opened top-level with an opener and without a request in the URL
   stays on its loading screen and waits for the request by `postMessage`, instead of showing the "no request" error
   page (`src/common.js:115`). The bundled `RpcServer` (`src/lib/RpcServer.es.js`) already has the pieces the
   iframes use: the message listener, the `ping` handler, the allowed-origin check on the message's origin and the
   reply to the message's source with that origin as target. Requirements: top-level pages accept a request only
   from `window.opener`; the request is stored like a redirect request (`sessionStorage` `request-<id>` and the
   `rpcId` URL parameter) together with a marker to answer the opener, so a reload of the popup still answers; if no
   request arrives within a timeout, and for pages without an opener, the error page is shown as today. The redirect
   path stays unchanged for redirect mode and the request app. The client gets the matching popup request behavior
   (open, ping, send, wait for the reply or the popup closing).
4. **No `Cross-Origin-Opener-Policy` on the request pages.** Any value other than `unsafe-none` there cuts
   `window.opener` and with it the popup protocol. Checked on 2026-11-30: `keyguard.nimiq.com`,
   `keyguard.nimiq-testnet.com`, `wallet.nimiq.com` and `hub.nimiq.com` send no such header, and the Keyguard
   repository defines none. Add the absence as a check to `tools/deploymentValidator.js`, so the planned move of the
   headers to CloudFront policies cannot introduce one unnoticed. The Wallet may at most send
   `same-origin-allow-popups`.
5. **Cross-tab hand-off:** when opened as a popup, `import` and `sign-swap` pass their temporary secrets to the
   Keyguard iframe of the requesting tab over a `BroadcastChannel`, and only resolve once that iframe acknowledged.
   The iframe keeps them like the current `sessionStorage` entries, so `deriveAddresses`, `releaseKey` and
   `signSwapTransactions` stay as they are. Requirements: only the requesting tab's iframe keeps the secret (other
   Wallet tabs ignore it, e.g. via a nonce from the request); without acknowledgement, fall back to the current
   path, which covers redirect mode and the request app. To verify: `BroadcastChannel` between the top-level
   Keyguard and its iframe inside the Wallet is not partitioned (same site), including Safari/iOS; where it is, the
   existing encrypted cookie fallback remains. The partition detection in `NonPartitionedSessionStorage` must change
   with it: today an iframe that finds no top-level marker in its own tab concludes that storage is partitioned and
   switches the browser to cookie mode permanently, which is exactly the situation of a popup with the iframe in
   another tab.
6. Remove the Safe origin from the iframe `frame-ancestors` (`tools/deploymentValidator.js`) during cleanup; the
   Safe is treated as retired.

### 8. `@nimiq/hub-api` 2

Same API for the third-party requests, default endpoint on the Wallet's request app. Removed: account management
methods, iframe methods, checkout v2 types. The source moves out of the Hub repository (proposal: into the Wallet
repository). The Wallet itself no longer depends on the package; the request and result types it needs come from
this source and from `@nimiq/keyguard-client`.

## Data migration

- **Source:** on the Hub origin: IndexedDB `nimiq-hub` (`accounts`, salt), IndexedDB `nimiq-cashlinks`, localStorage
  `ledger-swap-proxy-salt`. Not migrated (proposal): `_recentAccount`, the checkout preferences and the list of
  last claimed multi-cashlinks, which only hold UI convenience state.
- **Export:** a Hub release adds an export of the full entries, restricted to the Wallet origin, as iframe method
  and as top-level request. The iframe is used where it can read IndexedDB; Safari/iOS need the top-level variant
  once (a redirect round trip, or a popup started by a click). The response size (many addresses or cashlinks) must
  fit the transport; page the export if needed.
- **Mirror phase:** the Wallet imports the export through the iframe on every sync; the Hub stays the source of
  truth. Mismatches with `list()` are reported. Safari/iOS are not mirrored and keep using the Hub for everything
  until cutover (proposal): a top-level export cannot run on every sync, and a one-time copy would go stale while
  the Hub is still the writer. These browsers therefore meet the direct flows first at cutover; the testnet cutover
  and the browser matrix have to cover them before mainnet.
- **Cutover:** a final import (including cashlink secrets and salts), then a persisted flag makes the Wallet the
  source of truth and it never syncs from the Hub again. Every entry point that needs accounts (Wallet, request app,
  cashlink route) triggers the import if it has not happened in this browser.
- **Afterwards:** the Hub's data stays untouched and readable. The export page remains part of the static bundle
  indefinitely, for browsers that open the new Wallet for the first time much later.
- **Lost Hub data:** if the Hub's storage is gone but the Wallet still knows the accounts, a login with the same
  key attaches `keyId` and paths to the existing account (matched by address) and keeps its id.
- **Fixtures to test:** entries without the optional fields, legacy (single address) accounts, Ledger accounts,
  HTLC contracts, cashlinks in the old `keyPair` format and with `date` instead of `timestamp`.

## Phases

Each phase ships on its own; phases 1 to 4 keep the Hub fully working.

| Phase | Content                                                                                                                                                                                                                                                                                                                                             | Exit criterion                                                                                     |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 0     | Vue 3 migration released                                                                                                                                                                                                                                                                                                                            |                                                                                                    |
| 1     | **Mirror.** Hub: export method. Keyguard: origin list, popup requests, headers. Wallet: store fields, import during sync, cross-tab sync, mismatch reporting                                                                                                                                                                                        | Wallet holds `keyId` and paths for all accounts where the iframe can read them                     |
| 2     | **Direct signing.** Popup request behavior, `src/keyguard.ts`, redirect handlers, Keyguard iframe. Switch flows that do not change account data, one by one, each with the Hub as fallback: NIM, staking, Polygon and BTC transactions, password change, swap refund; swap setup once the Keyguard hand-off is released                             | No Hub popup for signing on browsers with mirrored data                                            |
| 3     | **Ledger.** `LedgerUi`, Ledger signer, Ledger signing flows and swaps, with Hub fallback                                                                                                                                                                                                                                                            | Ledger signing without the Hub                                                                     |
| 4     | **Request app.** Entry, RPC server, third-party views, shared cashlink and onboarding components, cashlink route, bridge bundle, `@nimiq/hub-api` 2 (pre-release). Runs next to the Hub on testnet; on mainnet it is deployed too, but only reachable with the pre-release client and limited to requests that do not write account data (proposal) | Old and new clients pass the compatibility matrix on testnet; signing requests verified on mainnet |
| 5     | **Cutover** (testnet, then mainnet). Wallet: native onboarding and all account-changing flows, final import, source-of-truth flag. `hub.nimiq.com`: static bundle replaces the Hub. Publish `@nimiq/hub-api` 2. Deploy order: Keyguard (already allows both) → Wallet → Hub bundle, closely together                                                | Hub app no longer deployed                                                                         |
| 6     | **Cleanup.** Remove `@nimiq/hub-api`, `src/hub.ts`, fallbacks and flags from the Wallet; drop the Hub origin from the Keyguard; archive the Hub repository; watch bridge usage                                                                                                                                                                      |                                                                                                    |

Flows that change account data (onboarding, add address, rename, logout, activations, export flags, cashlinks,
permissions) switch only at cutover, so there is never more than one writer of account data.

## Verification

- **Unit tests** for the ported logic: id derivation, default labels, cashlink encoding, address detection with a
  mocked network, request parsing (carry over the Hub's tests).
- **Compatibility matrix** for the bridge: published `@nimiq/hub-api` 1.x builds (oldest, a middle one, 1.17) in
  popup and redirect mode, plus `http-post` responses, automated with Playwright.
- **Migration tests** with seeded Hub storage (fixtures above), comparing the imported state.
- **Browser matrix:** Chrome, Firefox, Safari, iOS Safari, Samsung Internet (redirect mode), installed PWA. Focus:
  popup requests and replies by `postMessage` (needs `window.opener`), popup reloads, `BroadcastChannel` hand-off,
  iframe storage access, referrer handling in redirect mode.
- **Ledger:** manual tests with devices for every ported flow.
- **Look:** ported views can be compared with the Hub using the before/after harness of the Vue 3 migration.

## Risks

1. **Browser storage rules.** Partitioning, iframe storage access and `BroadcastChannel` behave differently per
   browser, especially Safari. Mitigation: Hub fallback until cutover, the Keyguard's existing fallback, early tests.
2. **Old cached Wallet builds at cutover** still call the Hub. The bridge answers their requests with a reload
   prompt; their `list()` call fails without effect, as the sync is not awaited.
3. **Rollback after cutover** loses accounts created since (their keys stay in the Keyguard; a login restores
   them). Keep the last Hub build deployable.
4. **Larger attack surface.** The Wallet origin becomes the Keyguard's only trusted caller and holds cashlink
   secrets. The repository defines no CSP for the Wallet. Add one and review third-party integrations before
   cutover.
5. **Bridge.** It vouches for the caller's origin; a bug there affects origin-based permissions and what the user
   is shown as requesting app.
6. **Ledger port.** The largest views (`SetupSwapLedger.vue` 1645 lines, `SignTransactionLedger.vue` 1225 lines)
   need device testing.
7. **Popups.** The popup must open within the click, also when the request data follows later. The protocol depends
   on `window.opener`, which a `Cross-Origin-Opener-Policy` header or an in-app browser can cut. Mitigation: header
   check in the Keyguard's deployment validator, redirect mode as fallback.
8. **Clients loading `@nimiq/hub-api` unpinned from a CDN** jump to version 2 and lose removed methods.
9. **Dropped flows.** Checkout v2 users (`cryptopayment.link`) and users with unmigrated pre-2019 accounts lose
   their path. Check usage before removing.

## Alternatives considered

- **Server-side forwarding of `hub.nimiq.com` only.** Breaks all existing popup and redirect clients (finding 5).
- **Serving the request app on both origins.** The Keyguard would have to trust two origins forever, and the Hub
  origin would need the Wallet's data through an iframe, which fails on Safari.
- **Wallet-origin request popup for the Wallet's own flows.** Keeps an extra page load per request.
- **Same-origin return page for the popup** (earlier draft): the Keyguard redirects the popup to a static page on
  the Wallet origin, which hands the result to the main window and closes. Leaves the Keyguard's reply path
  untouched and could work without `window.opener`, but adds a page and a navigation per request and puts the
  result into a Wallet URL. The Keyguard needs a release for the origin list anyway.
- **URL request with a `postMessage` reply** (`responseMethod=post-message` of `@nimiq/rpc`, earlier draft). A
  smaller step from the redirect protocol, but request data stays in the URL, the caller is still identified by the
  referrer, and flows with asynchronous request data need a placeholder (`about:blank` or a Wallet page) before the
  Keyguard loads.
- **Keeping the Keyguard iframe in the popup tab** (the popup returns to a Wallet page that hosts the iframe during
  address detection and swaps). Works without the hand-off, but the popup cannot close after the user is done.
- **Cookie-based hand-off for all browsers.** Already implemented for Safari, but cookies are to be avoided.
- **Lift-and-shift** (port the whole Hub as a second entry first) or **big bang.** The first ports views that are
  deleted later and keeps two account stores; the second cannot be verified step by step.

## Open questions

- Path of the request app (`/request/`) and where the `@nimiq/hub-api` source lives.
- How to inform checkout v2 users and users with unmigrated legacy accounts, and whether usage numbers confirm the
  removal.
- When the gift cards switch to `@nimiq/hub-api` 2.
- How long the bridge stays; decide from usage numbers.
- Keyguard releases: who ships them, and whether the origin list, the popup requests and the `BroadcastChannel`
  hand-off need a security review with lead time. Phases 1 and 2 depend on them. Contingency if the hand-off is
  late: for login and swap setup, let the popup return by redirect to a Wallet page that hosts the Keyguard iframe
  (see alternatives).
- Keyguard server headers are configured outside the repository: who adds the Wallet origin to the testnet
  `/request/swap-iframe/` policy and keeps `Cross-Origin-Opener-Policy` off the request pages.
- CSP for the Wallet origin.
- Whether the Hub's `hubexport` page (list of stored cashlink links) needs a replacement in the Wallet.
- Translations: carry over the Hub's strings for ported views (as done for the vue-components port).
