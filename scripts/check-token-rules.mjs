/**
 * Verifies the design-token lint rules actually fire.
 *
 * This exists because of a specific failure mode: an oxlint JS plugin that fails
 * to load reports nothing, and a run with zero findings looks exactly like a
 * clean pass. The token rules are the only thing enforcing that every color,
 * spacing, radius, and duration comes from the theme, so silently losing them
 * would let the whole discipline rot with the build still green.
 *
 * It runs oxlint over a fixture containing known-bad and known-good lines, then
 * checks that every bad line is reported and no good line is. Both directions
 * matter: a rule that fires on everything gets switched off within a week.
 *
 * Run with `pnpm check:tokens`.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const FIXTURE = "tools/oxlint/design-tokens/__fixture.tsx";
const FIXTURE_CONFIG = "tools/oxlint/design-tokens/fixture.oxlintrc.json";

/**
 * Lines that must be reported, and lines that must not.
 *
 * Derived from the fixture's own `should FAIL` / `should PASS` markers rather
 * than hardcoded numbers, so adding a case to the fixture does not mean editing
 * two files and getting them out of step.
 */
function readExpectations() {
  const lines = readFileSync(FIXTURE, "utf8").split("\n");
  const mustFail = new Set();
  const mustPass = new Set();

  let section = null;

  lines.forEach((line, index) => {
    const lineNumber = index + 1;

    if (line.includes("should FAIL")) {
      section = "fail";
      return;
    }
    if (line.includes("should PASS")) {
      section = "pass";
      return;
    }
    if (section === null) return;

    // Only lines that actually contain a class string or a style prop are
    // candidates. Declarations, comments, and closing braces are not.
    const isCandidate =
      /=\s*"/.test(line) || /style=\{\{/.test(line) || /^\s{2}"/.test(line) || /^\s+"/.test(line);
    if (!isCandidate) return;

    if (section === "fail") {
      mustFail.add(lineNumber);
    } else {
      mustPass.add(lineNumber);
    }
  });

  return { mustFail, mustPass };
}

/** Line numbers oxlint reported a design-token finding on. */
function runLint() {
  let output = "";
  try {
    // A dedicated config, because the fixture is deliberately full of violations
    // and therefore sits in the root config's `ignorePatterns` to keep the
    // repo-wide lint clean. That ignore wins even when the file is named
    // explicitly, and `--no-ignore` does not override it: the flag only affects
    // ignore *files*, not config patterns. Pointing at a config with no ignores
    // is the only way to lint the file on purpose.
    output = execFileSync("npx", ["oxlint", "--config", FIXTURE_CONFIG, FIXTURE], {
      encoding: "utf8",
    });
  } catch (error) {
    // oxlint exits non-zero when it finds anything, which is the expected case
    // here: the fixture contains deliberate violations.
    output = `${error.stdout ?? ""}${error.stderr ?? ""}`;
  }

  const reported = new Set();
  for (const line of output.split("\n")) {
    if (!line.includes("design-tokens(")) continue;
    const match = /__fixture\.tsx:(\d+):/.exec(line);
    if (match !== null) {
      reported.add(Number(match[1]));
    }
  }
  return { reported, output };
}

const { mustFail, mustPass } = readExpectations();
const { reported, output } = runLint();

if (mustFail.size === 0) {
  process.stdout.write("check:tokens: fixture has no failing cases, which cannot be right\n");
  process.exit(1);
}

const missed = [...mustFail].filter((line) => !reported.has(line)).toSorted((a, b) => a - b);
const falsePositives = [...mustPass].filter((line) => reported.has(line)).toSorted((a, b) => a - b);

if (reported.size === 0) {
  process.stdout.write(
    "check:tokens FAILED: oxlint reported no design-token findings at all.\n" +
      "The plugin almost certainly failed to load. A plugin that does not load is\n" +
      "silent, so this looks identical to a clean pass in CI.\n\n" +
      `${output}\n`,
  );
  process.exit(1);
}

if (missed.length > 0 || falsePositives.length > 0) {
  process.stdout.write("check:tokens FAILED\n");
  if (missed.length > 0) {
    process.stdout.write(
      `  not caught (should have been): ${FIXTURE} lines ${missed.join(", ")}\n`,
    );
  }
  if (falsePositives.length > 0) {
    process.stdout.write(
      `  wrongly flagged (are legitimate): ${FIXTURE} lines ${falsePositives.join(", ")}\n`,
    );
  }
  process.exit(1);
}

process.stdout.write(
  `check:tokens ok — ${mustFail.size} violations caught, ${mustPass.size} legitimate patterns allowed\n`,
);
