import { isAbsolute, relative, resolve, sep } from "node:path"

export type PilotStatus = "running" | "idle" | "retry"

export interface ActivityItem {
  id: string
  name: string
  detail?: string
  risk?: string
  status: "running" | "success" | "error"
  error?: string
  at: number
}

export interface ToolDescription {
  detail?: string
  risk?: string
}

export interface PilotCriterion {
  id?: string
  text: string
  done: boolean
  evidence?: string
}

export interface PilotContractSummary {
  spec: string
  done: number
  total: number
  criteria: PilotCriterion[]
}

export interface PilotLessonsSummary {
  approved: number
  drafts: { title: string; body: string }[]
}

export interface PilotGraphSummary {
  files: number
  symbols: number
  calls: number
  builtAt: number
  truncated: boolean
}

export interface PilotVerifySummary {
  success: boolean
  timedOut: boolean
  command: string
  durationMs: number
  criterion?: number
  recorded: boolean
  at: number
}

export function truncate(value: string, max: number): string {
  const flat = value.replace(/\s+/g, " ").trim()
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`
}

export function formatCost(cost: number): string {
  if (!Number.isFinite(cost) || cost <= 0) return "$0.0000"
  return `$${cost.toFixed(4)}`
}

function asRecord(input: unknown): Record<string, unknown> | undefined {
  return input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : undefined
}

function stringField(input: unknown, keys: readonly string[]): string | undefined {
  const record = asRecord(input)
  if (!record) return undefined
  for (const key of keys) {
    const value = record[key]
    if (typeof value === "string" && value.trim()) return value
  }
  return undefined
}

export function extractCommand(input: unknown): string | undefined {
  return stringField(input, ["command", "cmd", "script"])
}

export function extractPath(input: unknown): string | undefined {
  return stringField(input, ["filePath", "file_path", "path", "file", "target", "destination"])
}

export function extractDetail(toolName: string, input: unknown): string | undefined {
  const command = extractCommand(input)
  if (command) return `$ ${truncate(command, 160)}`
  const path = extractPath(input)
  if (path) return truncate(path, 160)
  const other = stringField(input, ["pattern", "query", "url", "description", "text", "prompt"])
  if (other) return truncate(other, 160)
  void toolName
  return undefined
}

const WRITE_TOOLS = /(?:edit|write|patch|delete|remove|create|move|rename|replace|insert|apply)/i
const ENV_PATH = /(^|[\\/])\.env(\.|$)/i

function isOutsideProject(projectRoot: string, filePath: string): boolean {
  if (filePath.startsWith("~/")) return true
  const root = resolve(projectRoot)
  const target = resolve(root, filePath)
  const rel = relative(root, target)
  return rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)
}

function shellRisk(command: string): string | undefined {
  const tokens = command.toLowerCase().split(/\s+/).filter(Boolean)

  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]!
    if (token === "rm" || token.endsWith("/rm")) {
      const args = tokens.slice(index + 1).filter((arg) => arg.startsWith("-"))
      const short = args.filter((arg) => !arg.startsWith("--")).join("")
      const long = args.filter((arg) => arg.startsWith("--"))
      const recursive = short.includes("r") || long.includes("--recursive")
      const force = short.includes("f") || long.includes("--force")
      if (recursive && force) return "recursive forced delete (rm -rf)"
      if (recursive) return "recursive delete (rm -r)"
    }
  }

  if (/\bgit\s+push\b[^\n]*(?:--force\b|--force-with-lease\b|\s-f\b)/i.test(command)) return "force push"
  if (/\bgit\s+reset\s+--hard\b/i.test(command) || /\bgit\s+clean\s+-[a-z]*f/i.test(command)) {
    return "destructive git command"
  }
  if (/\bsudo\b/i.test(command)) return "elevated privileges (sudo)"
  if (/\bchmod\s+(?:-r\s+)?777\b/i.test(command)) return "world-writable permissions (chmod 777)"
  if (/\bmkfs(?:\.\w+)?\b/i.test(command) || /\bdd\s+if=/i.test(command)) return "raw disk write"
  if (/\b(?:curl|wget)\b[^|\n]*\|\s*(?:sudo\s+)?(?:sh|bash|zsh)\b/i.test(command)) {
    return "pipes a remote script into a shell"
  }
  if (/\b(?:npm|pnpm|yarn|cargo)\s+publish\b/i.test(command)) return "publishes a package"
  if (/\b(?:drop|truncate)\s+table\b/i.test(command)) return "destructive SQL"
  if (/(?:^|\s)(?:>|>>)\s*[^\s|;&]*\.env(?:\.|$|\s|[;&|])/i.test(command)) return "modifies .env"
  if (/\btee\s+[^\s|;&]*\.env(?:\.|$|\s|[;&|])/i.test(command)) return "modifies .env"
  return undefined
}

/**
 * Assess how risky a tool call is. This is advisory: it highlights commands and file writes
 * that deserve a second look, and never blocks anything.
 */
export function assessRisk(toolName: string, input: unknown, projectRoot: string): string | undefined {
  const command = extractCommand(input)
  if (command) {
    const risk = shellRisk(command)
    if (risk) return risk
  }

  const filePath = extractPath(input)
  if (filePath) {
    if (ENV_PATH.test(filePath)) return "touches .env (secrets)"
    if (WRITE_TOOLS.test(toolName) && isOutsideProject(projectRoot, filePath)) {
      return "modifies outside the project"
    }
  }
  return undefined
}

export function describeTool(toolName: string, input: unknown, projectRoot: string): ToolDescription {
  return {
    detail: extractDetail(toolName, input),
    risk: assessRisk(toolName, input, projectRoot),
  }
}

/** Read the active contract for a session from the raw contents of contracts.json. */
export function contractSummary(raw: unknown, sessionID: string): PilotContractSummary | undefined {
  const contracts = asRecord(asRecord(raw)?.contracts)
  const contract = asRecord(contracts?.[sessionID])
  if (!contract || contract.closedAt !== undefined) return undefined
  const spec = typeof contract.spec === "string" ? contract.spec : ""
  const rawCriteria = Array.isArray(contract.criteria) ? contract.criteria : []
  const criteria: PilotCriterion[] = []
  for (const item of rawCriteria) {
    const criterion = asRecord(item)
    if (!criterion || typeof criterion.text !== "string") continue
    criteria.push({
      ...(typeof criterion.id === "string" ? { id: criterion.id } : {}),
      text: criterion.text,
      done: criterion.done === true,
      ...(typeof criterion.evidence === "string" ? { evidence: criterion.evidence } : {}),
    })
  }
  return {
    spec,
    done: criteria.filter((criterion) => criterion.done).length,
    total: criteria.length,
    criteria,
  }
}

/** Latest verification run for a session from verify.json produced by opencode-forge-verify. */
export function verifySummary(raw: unknown, sessionID: string): PilotVerifySummary | undefined {
  const record = asRecord(raw)
  const runs = Array.isArray(record?.runs) ? record.runs : []
  for (let index = runs.length - 1; index >= 0; index--) {
    const run = asRecord(runs[index])
    if (!run || run.sessionID !== sessionID || typeof run.command !== "string") continue
    return {
      success: run.success === true,
      timedOut: run.timedOut === true,
      command: run.command,
      durationMs: typeof run.durationMs === "number" ? run.durationMs : 0,
      ...(typeof run.criterion === "number" ? { criterion: run.criterion } : {}),
      recorded: run.recorded === true,
      at: typeof run.at === "number" ? run.at : 0,
    }
  }
  return undefined
}

/** Summarize graph.json produced by opencode-forge-graph. */
export function graphSummary(raw: unknown): PilotGraphSummary | undefined {
  const record = asRecord(raw)
  if (!record || record.version !== 1 || typeof record.builtAt !== "number") return undefined
  const files = asRecord(record.files)
  const symbols = asRecord(record.symbols)
  const calls = Array.isArray(record.calls) ? record.calls : []
  if (!files || !symbols) return undefined
  const symbolCount = Object.values(symbols).filter((item) => {
    const symbol = asRecord(item)
    return symbol !== undefined && symbol.kind !== "module"
  }).length
  return {
    files: Object.keys(files).length,
    symbols: symbolCount,
    calls: calls.length,
    builtAt: record.builtAt,
    truncated: record.truncated === true,
  }
}

/** Summarize lessons.json: how many are approved and which drafts are waiting. */
export function lessonsSummary(raw: unknown): PilotLessonsSummary {
  const lessons = Array.isArray(asRecord(raw)?.lessons) ? (asRecord(raw)!.lessons as unknown[]) : []
  let approved = 0
  const drafts: { title: string; body: string }[] = []
  for (const item of lessons) {
    const lesson = asRecord(item)
    if (!lesson) continue
    if (lesson.status === "approved") {
      approved++
    } else if (lesson.status === "draft") {
      drafts.push({
        title: typeof lesson.title === "string" ? lesson.title : "Lesson",
        body: typeof lesson.body === "string" ? lesson.body : "",
      })
    }
  }
  return { approved, drafts }
}
