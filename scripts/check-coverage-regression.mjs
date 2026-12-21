import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const [baseRoot, currentRoot, baseRef] = process.argv.slice(2);

if (!baseRoot || !currentRoot) {
  console.error(
    "Usage: check-coverage-regression.mjs <baseRoot> <currentRoot> [baseRef]",
  );
  process.exit(1);
}

const reports = [
  ["@evevault/shared", "packages/shared/coverage/coverage-summary.json"],
  ["@evevault/extension", "apps/extension/coverage/coverage-summary.json"],
  ["@evevault/web", "apps/web/coverage/coverage-summary.json"],
];

const metrics = ["lines", "statements", "functions", "branches"];
// Extra uncovered lines (or statements, functions, branches) any file may gain.
const tolerance = Number(process.env.UNCOVERED_TOLERANCE ?? 3);
// Share of the lines a file gains that may be left uncovered: 0.2 asks for
// 80% coverage of new code, and of new files, on top of the tolerance.
const newUncoveredShare = Number(process.env.NEW_UNCOVERED_SHARE ?? 0.2);

/**
 * Strip the machine-specific absolute prefix from a coverage path, leaving a
 * repo-relative key like "apps/extension/src/lib/foo.ts". Istanbul embeds the
 * full checkout path in every key, which differs across runs/machines.
 */
function repoRelative(absPath) {
  for (const marker of ["/apps/", "/packages/"]) {
    const idx = absPath.indexOf(marker);
    if (idx !== -1) return absPath.slice(idx + 1);
  }
  return absPath;
}

/**
 * Files renamed since baseRef, new path -> old path, so a moved file is
 * compared with its old self and not judged as new code. Empty without a
 * baseRef or when git cannot tell.
 */
function renamesSince(ref) {
  const renames = new Map();
  if (!ref) return renames;
  try {
    const out = execFileSync(
      "git",
      ["diff", "--name-status", "-M", "-z", ref, "HEAD", "--"],
      { encoding: "utf8" },
    );
    const fields = out.split("\0");
    for (let i = 0; i < fields.length; ) {
      const status = fields[i];
      if (!status) break;
      if (status.startsWith("R") || status.startsWith("C")) {
        renames.set(fields[i + 2], fields[i + 1]);
        i += 3;
      } else {
        i += 2;
      }
    }
  } catch (error) {
    console.warn(
      `Could not read renames since ${ref}; moved files count as new: ${error.message}`,
    );
  }
  return renames;
}

function readReport(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function byRepoPath(report) {
  const files = new Map();
  for (const [p, v] of Object.entries(report)) {
    if (p !== "total") files.set(repoRelative(p), v);
  }
  return files;
}

const none = { total: 0, covered: 0 };

// "packages/shared/coverage/coverage-summary.json" -> "packages/shared"
function packageDir(reportPath) {
  return path.dirname(path.dirname(reportPath));
}

/** Whether a path exists at ref; true when that cannot be told. */
function existsAt(ref, repoPath) {
  if (!ref) return true;
  const git = (args) => {
    try {
      execFileSync("git", args, { stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  };
  if (!git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`])) return true;
  return git(["cat-file", "-e", `${ref}:${repoPath}`]);
}

function fmtPct(pct) {
  return `${pct.toFixed(1)}%`;
}

function fmtDelta(delta) {
  if (Math.abs(delta) < 0.05) return "±0%";
  const sign = delta > 0 ? "+" : "";
  return `${sign}${delta.toFixed(1)}%`;
}

const renames = renamesSince(baseRef);

let overallFailed = false;
const summaryRows = [];

for (const [name, reportPath] of reports) {
  const basePath = path.join(baseRoot, reportPath);
  const currentPath = path.join(currentRoot, reportPath);

  if (!fs.existsSync(currentPath)) {
    console.error(`Missing current report for ${name}: ${currentPath}`);
    process.exit(1);
  }
  let baseData = {};
  if (fs.existsSync(basePath)) {
    baseData = readReport(basePath);
  } else if (existsAt(baseRef, packageDir(reportPath))) {
    // The base has the package but no report: the baseline run failed.
    console.error(`Missing baseline report for ${name}: ${basePath}`);
    process.exit(1);
  } else {
    // A package the base does not have yet is all new code.
    console.log(`${name} is new; all of it counts as new code`);
  }
  const currentData = readReport(currentPath);

  const baseByRel = byRepoPath(baseData);
  const regressions = [];

  // Every file the pull request has, so new files are checked too. Files
  // only the base has were deleted or renamed and are not regressions.
  for (const [rel, currentMetrics] of byRepoPath(currentData)) {
    const baseMetrics =
      baseByRel.get(rel) ?? baseByRel.get(renames.get(rel)) ?? {};

    for (const metric of metrics) {
      const base = baseMetrics[metric] ?? none;
      const current = currentMetrics[metric];
      const baseUncovered = base.total - base.covered;
      const currentUncovered = current.total - current.covered;
      const added = Math.max(0, current.total - base.total);
      const allowed = tolerance + Math.ceil(newUncoveredShare * added);

      if (currentUncovered > baseUncovered + allowed) {
        regressions.push({
          rel,
          metric,
          baseUncovered,
          currentUncovered,
          added,
          allowed,
        });
      }
    }
  }

  if (regressions.length > 0) {
    console.error(`\n❌ ${name}: coverage regression detected`);
    for (const r of regressions) {
      console.error(
        `   ${r.rel}\n     ${r.metric}: ${r.baseUncovered} uncovered → ${r.currentUncovered} uncovered (+${r.currentUncovered - r.baseUncovered}, ${r.added} added, ${r.allowed} allowed)`,
      );
    }
    overallFailed = true;
  } else {
    console.log(`✓ ${name}`);
  }

  // Collect totals for the Markdown summary table.
  const baseTotal = baseData.total ?? {};
  const currentTotal = currentData.total ?? {};
  const row = { name, failed: regressions.length > 0 };
  for (const metric of metrics) {
    row[metric] = {
      current: currentTotal[metric]?.pct ?? 0,
      delta: (currentTotal[metric]?.pct ?? 0) - (baseTotal[metric]?.pct ?? 0),
    };
  }
  summaryRows.push(row);
}

// Build a Markdown table of per-package totals with base→current deltas.
// Written to GITHUB_STEP_SUMMARY when running in CI; printed to stdout locally.
const mdLines = [
  "## Coverage",
  "",
  "| Package | Status | Lines | Statements | Functions | Branches |",
  "| ------- | :----: | ----- | ---------- | --------- | -------- |",
];
for (const row of summaryRows) {
  const status = row.failed ? "❌" : "✅";
  const cols = metrics.map((m) => {
    const { current, delta } = row[m];
    return `${fmtPct(current)} *(${fmtDelta(delta)})*`;
  });
  mdLines.push(`| ${row.name} | ${status} | ${cols.join(" | ")} |`);
}
mdLines.push("");

const mdOutput = mdLines.join("\n");

if (process.env.GITHUB_STEP_SUMMARY) {
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, mdOutput);
} else {
  console.log("\n" + mdOutput);
}

if (overallFailed) {
  console.error(
    "\nOne or more files gained more uncovered code than allowed: " +
      `${tolerance} plus ${Math.round(newUncoveredShare * 100)}% of what they added.`,
  );
  process.exit(1);
}
console.log("\nCoverage maintained.");
