# Usage statistics

EVE Vault can send usage statistics: counts of how often signing, connecting and transactions succeed or fail, and how long transactions take to confirm. They are used to detect outages and regressions.

**This is opt-in.** Nothing is sent until you choose **Allow** in the bar shown at the bottom of the screen after you first log in. You can change your choice at any time with the **Share usage statistics** switch in the account menu. Your choice is kept across logout.

On Firefox, choosing **Allow** opens Firefox's own data collection prompt, and the statistics are listed as optional "technical and interaction data". You can also turn them on or off under the extension's **Permissions and data** in `about:addons`. Vault follows whichever choice you made last.

## What is never collected

- Wallet addresses, account names, emails or any login token
- dApp names, URLs or origins
- Transaction contents, amounts, coin types or digests
- Error messages or server responses
- User, device or session identifiers
- Timestamps of individual actions

Every value sent comes from the fixed lists below. Code that tries to record anything else is rejected at compile time and dropped at runtime. The server rejects it as well.

## What is sent

Observations are batched in memory and sent once 25 have built up, or after a short random delay: roughly 15–45 seconds on the web, and 2.5–7.5 seconds in the extension, whose background worker can be stopped when idle. Each request looks like this:

```json
{
  "schema_version": 1,
  "app_version": "0.1",
  "surface": "ext-chrome",
  "tenant": "live",
  "observations": [
    { "m": "vault_sign_requests_total", "l": { "action": "sign_tx", "outcome": "approved" }, "v": 1 }
  ]
}
```

| Field | Values |
| --- | --- |
| `app_version` | Major and minor version only, e.g. `0.1` |
| `surface` | `web`, `ext-chrome`, `ext-firefox` or `ext` |
| `tenant` | `live`, `ptu` or `other` |
| `v` | `1` for counts. For durations, milliseconds rounded to 10 ms |

While statistics are on, Vault's other requests to the EVE Frontier API (sign-in, zkLogin and sponsored transactions) also carry two headers, so the API can count requests per version and surface:

| Header | Value |
| --- | --- |
| `X-EveVault-Version` | Same as `app_version` |
| `X-EveVault-Surface` | Same as `surface` |

These headers are not sent while statistics are off.

Requests go to `https://api.<tier>.pub.evefrontier.com/vault/telemetry`, where `<tier>` is the selected server's tier. They are sent without cookies or authorization headers. As with any web request, the server sees your IP address. The collector does not store it or attach it to the statistics, but the infrastructure in front of the API, such as load balancers, may keep standard access logs as it does for every API request.

### Counters

| Metric | Labels |
| --- | --- |
| `vault_sign_requests_total` | `action`: `connect`, `sign_tx`, `sign_exec_tx`, `sign_sponsored_tx`, `sign_message`<br>`outcome`: `approved`, `rejected`, `error`, `abandoned`, `no_permission`<br>`abandoned`: the approval window was closed, or left unanswered for 10 minutes. A window closed while it was submitting an approved transaction counts as `approved`. |
| `vault_tx_submit_total` | `source`: `dapp`, `wallet`, `sponsored`<br>`outcome`: `success`, `onchain_failure`, `rpc_error` |
| `vault_login_total` | `flow`: `ext_popup`, `dapp_connect`, `web`<br>`step`: `idp`, `token_exchange`, `jwt_verify`, `zklogin_address`, `done`<br>`outcome`: `success`, `cancel`, `error`<br>A failed sign-in records the step it stopped at; `done` with `success` is a completed sign-in. For `web` and `dapp_connect` that includes looking up the zkLogin address. For `ext_popup` it means the sign-in token is stored: the extension looks up the address afterwards, the next time the popup opens, so this flow never records `zklogin_address`. |
| `vault_dependency_requests_total` | `dependency`: `sui_rpc` (submitting transactions), `auth_provider` (sign-in service; on the web, only requests the Vault makes itself, not those of the sign-in library), `vault_api` (EVE Frontier API: zkLogin address, sign-in token and proof)<br>`outcome`: `ok`, `http_error` (an error response), `network_error` (no response)<br>Only the dependency's name is sent, never the address or request. |
| `vault_connect_requests_total` | `origin`: `first_time`, `returning` (whether the dApp was connected before; the dApp itself is not sent) |

### Durations

Durations are rounded to 10 ms and capped at 10 minutes.

| Metric | Labels |
| --- | --- |
| `vault_tx_confirm_seconds` | `source` (as above). Time from submitting a signed transaction to its confirmation; the time spent reviewing and signing is not included. |
| `vault_login_seconds` | `flow` (as above). Time from starting sign-in to being signed in, including the time spent on the sign-in page. Recorded for completed sign-ins only. |
| `vault_dependency_seconds` | `dependency` (as above). Time until the service responds. Not recorded when there is no response. |

## Source

- Catalog: [`packages/shared/src/telemetry/metrics.ts`](../packages/shared/src/telemetry/metrics.ts)
- Consent: [`packages/shared/src/stores/telemetryStore.ts`](../packages/shared/src/stores/telemetryStore.ts)

- Shared catalog: [`docs/telemetry-catalog.json`](telemetry-catalog.json), copied verbatim into the collector's tests

Changes to the catalog must update this page, `telemetry-catalog.json` and the collector's copy of it in the same change.
