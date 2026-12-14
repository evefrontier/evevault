# Release extension (CI)

Workflow: [`.github/workflows/release-extension.yml`](../.github/workflows/release-extension.yml).

**Runs on:** publishing a GitHub Release, or **Run workflow** in Actions. Not on pull requests (the job also guards against a mistaken `pull_request` trigger).

**Output:** `eve-vault-chrome.zip` and `eve-vault-firefox.zip` — attached to the release, or as a workflow artifact when run manually. Stable URLs: `https://github.com/evefrontier/evevault/releases/latest/download/eve-vault-chrome.zip` and `https://github.com/evefrontier/evevault/releases/latest/download/eve-vault-firefox.zip`. `checksums.txt` covers both zips, and the attestation is generated over that checksums file.

**Secrets:** the names checked in the workflow (tenant `VITE_*` secrets, `VITE_FUSIONAUTH_*`, `EXTENSION_ID`). Use the GitHub **`build`** environment if your org scopes secrets there. `EXTENSION_ID` is Chrome `manifest.key` (base64 public key), not the 32-character id — see [`apps/extension/wxt.config.ts`](../apps/extension/wxt.config.ts).

`VITE_*` values are inlined into the bundle at build time.

**Release checks:** a release tag must point at a commit on the repository's default branch (currently `main`), or the build fails. Attaching the zips to the release waits for approval in the GitHub **`release`** environment; add required reviewers to that environment in the repository settings, since without them the approval passes on its own. The web image workflow uses the same two checks.

**Before uploading a zip to a store:** download it from the release and check it against the attestation, so the store gets the file CI built:

```bash
gh attestation verify eve-vault-chrome.zip --repo evefrontier/evevault
gh attestation verify eve-vault-firefox.zip --repo evefrontier/evevault
```
