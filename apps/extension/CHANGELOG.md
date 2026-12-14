# @evevault/extension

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
