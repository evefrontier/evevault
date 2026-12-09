// Read by wagoid/commitlint-github-action, which only loads a .mjs config.
export default {
  extends: ['@commitlint/config-conventional'],
  // Dependabot bodies ("Bumps [pkg](url) from X to Y", release notes) exceed
  // body/footer-max-line-length; its commits are signed off by dependabot[bot].
  ignores: [(message) => /^Signed-off-by: dependabot\[bot\]/m.test(message)],
}
