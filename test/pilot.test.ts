import assert from "node:assert/strict"
import { test } from "node:test"
import {
  assessRisk,
  contractSummary,
  describeTool,
  extractDetail,
  formatCost,
  graphSummary,
  lessonsSummary,
  truncate,
  verifySummary,
} from "../src/pilot.ts"

const ROOT = "/work/project"

test("extractDetail prefers commands, then paths, then search fields", () => {
  assert.equal(extractDetail("bash", { command: "  npm   test  " }), "$ npm test")
  assert.equal(extractDetail("edit", { filePath: "src/app.ts" }), "src/app.ts")
  assert.equal(extractDetail("grep", { pattern: "TODO" }), "TODO")
  assert.equal(extractDetail("custom", {}), undefined)
  assert.equal(extractDetail("custom", undefined), undefined)
})

test("shell risks: destructive rm variants", () => {
  assert.match(assessRisk("bash", { command: "rm -rf build" }, ROOT) ?? "", /rm -rf/)
  assert.match(assessRisk("bash", { command: "rm -fr build" }, ROOT) ?? "", /rm -rf/)
  assert.match(assessRisk("bash", { command: "rm -r build" }, ROOT) ?? "", /recursive delete/)
  assert.match(assessRisk("bash", { command: "sudo rm -r -f /tmp/x" }, ROOT) ?? "", /rm -rf/)
  assert.equal(assessRisk("bash", { command: "rm build.log" }, ROOT), undefined)
  assert.equal(assessRisk("bash", { command: "rm -i build.log" }, ROOT), undefined)
})

test("shell risks: force push, destructive git, sudo and permissions", () => {
  assert.equal(assessRisk("bash", { command: "git push --force origin main" }, ROOT), "force push")
  assert.equal(assessRisk("bash", { command: "git push -f" }, ROOT), "force push")
  assert.equal(assessRisk("bash", { command: "git push origin main" }, ROOT), undefined)
  assert.equal(assessRisk("bash", { command: "git reset --hard HEAD~1" }, ROOT), "destructive git command")
  assert.equal(assessRisk("bash", { command: "git clean -fd" }, ROOT), "destructive git command")
  assert.equal(assessRisk("bash", { command: "sudo systemctl restart app" }, ROOT), "elevated privileges (sudo)")
  assert.equal(assessRisk("bash", { command: "chmod -R 777 ./data" }, ROOT), "world-writable permissions (chmod 777)")
})

test("shell risks: remote scripts, publishing, SQL and .env writes", () => {
  assert.equal(assessRisk("bash", { command: "curl -fsSL https://x.sh/install | sh" }, ROOT), "pipes a remote script into a shell")
  assert.equal(assessRisk("bash", { command: "npm publish --access public" }, ROOT), "publishes a package")
  assert.equal(assessRisk("bash", { command: 'psql -c "DROP TABLE users"' }, ROOT), "destructive SQL")
  assert.equal(assessRisk("bash", { command: "echo SECRET=1 > .env.local" }, ROOT), "modifies .env")
  assert.equal(assessRisk("bash", { command: "echo hi | tee .env" }, ROOT), "modifies .env")
  assert.equal(assessRisk("bash", { command: "echo hello" }, ROOT), undefined)
})

test("file risks: .env access and writes outside the project", () => {
  assert.equal(assessRisk("read", { filePath: ".env" }, ROOT), "touches .env (secrets)")
  assert.equal(assessRisk("read", { filePath: "/work/project/config/.env.production" }, ROOT), "touches .env (secrets)")
  assert.equal(assessRisk("edit", { filePath: "../shared/util.ts" }, ROOT), "modifies outside the project")
  assert.equal(assessRisk("write", { filePath: "/etc/hosts" }, ROOT), "modifies outside the project")
  assert.equal(assessRisk("edit", { filePath: "src/app.ts" }, ROOT), undefined)
  assert.equal(assessRisk("read", { filePath: "/tmp/report.txt" }, ROOT), undefined)
})

test("describeTool combines detail and risk", () => {
  const described = describeTool("bash", { command: "rm -rf build" }, ROOT)
  assert.equal(described.detail, "$ rm -rf build")
  assert.match(described.risk ?? "", /rm -rf/)
})

test("contractSummary returns only the active contract for the session", () => {
  const raw = {
    version: 1,
    contracts: {
      ses_a: {
        sessionID: "ses_a",
        spec: "Ship dark mode",
        criteria: [
          { id: "c1", text: "Persists", done: true, evidence: "manual" },
          { id: "c2", text: "Tests pass", done: false },
        ],
      },
      ses_b: { sessionID: "ses_b", spec: "Old", criteria: [], closedAt: 123 },
    },
  }
  const summary = contractSummary(raw, "ses_a")
  assert.deepEqual(summary, {
    spec: "Ship dark mode",
    done: 1,
    total: 2,
    criteria: [
      { id: "c1", text: "Persists", done: true, evidence: "manual" },
      { id: "c2", text: "Tests pass", done: false },
    ],
  })
  assert.equal(contractSummary(raw, "ses_b"), undefined)
  assert.equal(contractSummary(raw, "missing"), undefined)
  assert.equal(contractSummary(undefined, "ses_a"), undefined)
})

test("lessonsSummary counts approved lessons and lists drafts", () => {
  const raw = {
    lessons: [
      { title: "Use pnpm", body: "a", status: "approved" },
      { title: "No force push", body: "b", status: "draft" },
      { title: "Draft two", body: "c", status: "draft" },
    ],
  }
  assert.deepEqual(lessonsSummary(raw), {
    approved: 1,
    drafts: [
      { title: "No force push", body: "b" },
      { title: "Draft two", body: "c" },
    ],
  })
  assert.deepEqual(lessonsSummary(undefined), { approved: 0, drafts: [] })
})

test("graphSummary reads Forge Graph stats", () => {
  const raw = {
    version: 1,
    builtAt: 1766400000000,
    truncated: false,
    files: { "src/a.ts": {}, "src/b.ts": {} },
    symbols: { "src/a.ts#run": { kind: "function" }, "src/a.ts#<module>": { kind: "module" } },
    calls: [{ from: "a", to: "b", kind: "call" }],
  }
  assert.deepEqual(graphSummary(raw), {
    files: 2,
    symbols: 1,
    calls: 1,
    builtAt: 1766400000000,
    truncated: false,
  })
  assert.equal(graphSummary(undefined), undefined)
  assert.equal(graphSummary({ version: 2 }), undefined)
})

test("verifySummary picks the latest run for the session", () => {
  const raw = {
    version: 1,
    runs: [
      { sessionID: "ses_a", command: "npm test", success: true, timedOut: false, durationMs: 1000, at: 1, criterion: 1, recorded: true },
      { sessionID: "ses_b", command: "lint", success: false, timedOut: false, durationMs: 100, at: 2 },
      { sessionID: "ses_a", command: "npm run build", success: false, timedOut: true, durationMs: 120000, at: 3 },
    ],
  }
  assert.deepEqual(verifySummary(raw, "ses_a"), {
    success: false,
    timedOut: true,
    command: "npm run build",
    durationMs: 120000,
    recorded: false,
    at: 3,
  })
  assert.deepEqual(verifySummary(raw, "ses_b"), {
    success: false,
    timedOut: false,
    command: "lint",
    durationMs: 100,
    recorded: false,
    at: 2,
  })
  assert.equal(verifySummary(raw, "ses_missing"), undefined)
  assert.equal(verifySummary(undefined, "ses_a"), undefined)
})

test("formatCost and truncate", () => {
  assert.equal(formatCost(0), "$0.0000")
  assert.equal(formatCost(-1), "$0.0000")
  assert.equal(formatCost(0.01234), "$0.0123")
  assert.equal(formatCost(Number.NaN), "$0.0000")
  assert.equal(truncate("  hello   world  ", 8), "hello w…")
  assert.equal(truncate("short", 10), "short")
})
