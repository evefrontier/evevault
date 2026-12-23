# @evevault/extension

## 0.2.2

### Patch Changes

- dApps can ask the EVE Vault web app's popup to sign a transaction, or sign and execute one, so players without the extension, on a phone too, can approve on-chain actions. Before signing, the popup shows the same simulated outcome, warnings and payload as the extension, and signs only for connected sites on the current network. Sponsored transactions still need the extension or the game client.
- Updated dependencies
  - @evevault/shared@0.2.2

## 0.2.1

### Patch Changes

- Hardening and fixes: the clipboard is cleared 60 seconds after a recovery phrase or private key is copied, the extension pauses unlocking after repeated wrong PINs, the id token from a silent renew is verified, and the keeper no longer installs or returns a key after the vault locks. Token sends read every coin page they need and leave SUI for gas, large amounts keep their digits when displayed, and zk proof errors no longer include the response body.
- Updated dependencies
  - @evevault/shared@0.2.1

## 0.2.0

### Minor Changes

- Stillness (live) support: bump wallet-core to 0.3.0, which carries the live world ids, so sponsored transaction bytes are verified on Stillness too
- Require approval to connect a site and send sign results only to the requesting page: a site not yet connected on the current chain opens a "Connect to site" popup, sign results and errors go to the requesting document, and a new Connected Sites screen lists connected sites and disconnects them. Sponsored transactions are refused for tenants whose world packages are unknown.

### Patch Changes

- Updated dependencies
  - @evevault/shared@0.2.0

## 0.1.4

### Patch Changes

- add statistics
- bump wallet-core to 0.2.1-alpha.5 and follow world contract upgrades
- Updated dependencies
  - @evevault/shared@0.1.4

## 0.1.3

### Patch Changes

- add taurus, tunguska and penumbra tenants and bump wallet-core to 0.2.1-alpha.3
- Updated dependencies
  - @evevault/shared@0.1.3

## 0.1.2

### Patch Changes

- add sponsored transactions for create, attach, detach
- Updated dependencies
  - @evevault/shared@0.1.2

## 0.1.1

### Patch Changes

- :qa!
- build image for web
- Updated dependencies
- Updated dependencies
  - @evevault/shared@0.1.1

## 0.1.0

### Minor Changes

- breaking change: use new sponsored transaction shape for entity model

### Patch Changes

- Updated dependencies
  - @evevault/shared@0.1.0

## 0.0.21

### Patch Changes

- Updated dependencies
  - @evevault/shared@0.0.21

## 0.0.20

### Patch Changes

- Updated dependencies
  - @evevault/shared@0.0.20

## 0.0.19

### Patch Changes

- guarding address alias calls, bug fixes
- Updated dependencies
  - @evevault/shared@0.0.19

## 0.0.18

### Patch Changes

- Require zkLogin accounts to register a recovery alias before signing
- Updated dependencies
  - @evevault/shared@0.0.18

## 0.0.17

### Patch Changes

- add transaction simulation to extension approval
- Updated dependencies
  - @evevault/shared@0.0.17

## 0.0.16

### Patch Changes

- add support for firefox
- Updated dependencies
  - @evevault/shared@0.0.16

## 0.0.15

### Patch Changes

- stability fixes
- Updated dependencies
  - @evevault/shared@0.0.15

## 0.0.14

### Patch Changes

- address aliasing
- Updated dependencies
  - @evevault/shared@0.0.14

## 0.0.13

### Patch Changes

- Updated dependencies
  - @evevault/shared@0.0.13

## 0.0.12

### Patch Changes

- Updated dependencies
  - @evevault/shared@0.0.12

## 0.0.11

### Patch Changes

- security fixes
- Updated dependencies
  - @evevault/shared@0.0.11

## 0.0.10

### Patch Changes

- stability fixes
  - @evevault/shared@0.0.10

## 0.0.9

### Patch Changes

- support localnet
  - @evevault/shared@0.0.9

## 0.0.8

### Patch Changes

- fix silent renew, security updates
- Updated dependencies
  - @evevault/shared@0.0.8

## 0.0.7

### Patch Changes

- double pin popup fixes, handling of bytestring txns, use dual-jwt auth flow
- Updated dependencies
  - @evevault/shared@0.0.7

## 0.0.6

### Patch Changes

- enhance balance and tx refreshes, standardises eve token, gql errors
- Updated dependencies
  - @evevault/shared@0.0.6

## 0.0.5

### Patch Changes

- implement tenant switching
- Updated dependencies
  - @evevault/shared@0.0.5
