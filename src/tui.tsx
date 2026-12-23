import { For, Show, createMemo, createSignal } from "solid-js"
import { Plugin } from "@opencode/plugin/tui"
import { join } from "node:path"
import {
  contractSummary,
  describeTool,
  formatCost,
  graphSummary,
  lessonsSummary,
  truncate,
  verifySummary,
  type ActivityItem,
  type PilotStatus,
} from "./pilot.ts"
import { forgeDir, readJson, resolveProjectRoot } from "./store.ts"

interface PilotPanelProps {
  panel: {
    sessionID: string
    width: number
    presentation: string
    focused: boolean
  }
}

function errorMessage(error: unknown): string {
  return truncate(error instanceof Error ? error.message : String(error), 120)
}

export default Plugin.define({
  id: "forge.pilot",
  async setup(context) {
    const directory = context.location?.directory ?? context.data.location.default().directory
    const projectRoot = resolveProjectRoot(directory)
    const stateDir = forgeDir(directory)
    const contractsPath = join(stateDir, "contracts.json")
    const lessonsPath = join(stateDir, "lessons.json")
    const graphPath = join(stateDir, "graph.json")
    const verifyPath = join(stateDir, "verify.json")

    const [feeds, setFeeds] = createSignal<Record<string, ActivityItem[]>>({})
    const [statuses, setStatuses] = createSignal<Record<string, PilotStatus>>({})
    const [pending, setPending] = createSignal<Record<string, number>>({})
    const [contractsRaw, setContractsRaw] = createSignal<unknown>(undefined)
    const [lessonsRaw, setLessonsRaw] = createSignal<unknown>(undefined)
    const [graphRaw, setGraphRaw] = createSignal<unknown>(undefined)
    const [verifyRaw, setVerifyRaw] = createSignal<unknown>(undefined)

    const toolNames = new Map<string, string>()

    const updateFeed = (sessionID: string, update: (items: ActivityItem[]) => ActivityItem[]) => {
      setFeeds((previous) => ({ ...previous, [sessionID]: update(previous[sessionID] ?? []) }))
    }

    const setStatus = (sessionID: string, status: PilotStatus) => {
      setStatuses((previous) => ({ ...previous, [sessionID]: status }))
    }

    const unsubscribe = context.data.listen(({ details: event }) => {
      switch (event.type) {
        case "session.tool.input.started":
          toolNames.set(event.data.id, event.data.name)
          break
        case "session.tool.called": {
          const name = toolNames.get(event.data.id) ?? "tool"
          const described = describeTool(name, event.data.input, projectRoot)
          const item: ActivityItem = {
            id: event.data.id,
            name,
            status: "running",
            at: event.created,
            ...(described.detail ? { detail: described.detail } : {}),
            ...(described.risk ? { risk: described.risk } : {}),
          }
          updateFeed(event.data.sessionID, (items) => [...items, item].slice(-40))
          break
        }
        case "session.tool.success":
          updateFeed(event.data.sessionID, (items) =>
            items.map((item) => (item.id === event.data.id ? { ...item, status: "success" as const } : item)),
          )
          break
        case "session.tool.failed":
          updateFeed(event.data.sessionID, (items) =>
            items.map((item) =>
              item.id === event.data.id
                ? { ...item, status: "error" as const, error: truncate(event.data.error.message, 160) }
                : item,
            ),
          )
          break
        case "permission.asked": {
          const sessionID = event.data.sessionID
          setPending((previous) => ({ ...previous, [sessionID]: (previous[sessionID] ?? 0) + 1 }))
          const item: ActivityItem = {
            id: `perm-${event.data.id}`,
            name: "permission",
            detail: truncate(`${event.data.action}: ${event.data.resources.join(", ")}`, 160),
            risk: "waiting for your permission",
            status: "running",
            at: event.created,
          }
          updateFeed(sessionID, (items) => [...items, item].slice(-40))
          break
        }
        case "permission.replied": {
          const sessionID = event.data.sessionID
          setPending((previous) => ({ ...previous, [sessionID]: Math.max(0, (previous[sessionID] ?? 0) - 1) }))
          updateFeed(sessionID, (items) =>
            items.map((item) =>
              item.id === `perm-${event.data.requestID}`
                ? { ...item, status: "success" as const, risk: undefined }
                : item,
            ),
          )
          break
        }
        case "session.status": {
          const state = event.data.status.type
          setStatus(
            event.data.sessionID,
            state === "busy" ? "running" : state === "retry" ? "retry" : "idle",
          )
          break
        }
        case "session.execution.started":
          setStatus(event.data.sessionID, "running")
          break
        case "session.execution.succeeded":
        case "session.execution.failed":
        case "session.execution.interrupted":
        case "session.idle":
          setStatus(event.data.sessionID, "idle")
          break
        default:
          break
      }
    })

    const refreshState = async () => {
      const [contracts, lessons, graph, verify] = await Promise.all([
        readJson<unknown>(contractsPath, undefined),
        readJson<unknown>(lessonsPath, undefined),
        readJson<unknown>(graphPath, undefined),
        readJson<unknown>(verifyPath, undefined),
      ])
      setContractsRaw(contracts)
      setLessonsRaw(lessons)
      setGraphRaw(graph)
      setVerifyRaw(verify)
    }
    await refreshState()
    const timer = setInterval(() => void refreshState(), 2000)

    const currentSession = (): string | undefined => {
      const route = context.ui.router.current()
      return route.type === "session" ? route.sessionID : undefined
    }

    const openPilot = () => {
      if (!currentSession()) {
        context.ui.toast.show({
          title: "Forge Pilot",
          message: "Open a session first.",
          variant: "warning",
        })
        return
      }
      const opened = context.ui.panel.open("forge.pilot")
      if (!opened) {
        context.ui.toast.show({
          title: "Forge Pilot",
          message: "Could not open the pilot panel in this view.",
          variant: "warning",
        })
      }
    }

    const explain = async () => {
      const sessionID = currentSession()
      if (!sessionID) {
        context.ui.toast.show({ title: "Forge Pilot", message: "Open a session first.", variant: "warning" })
        return
      }
      try {
        await context.client.session.prompt({
          sessionID,
          text: "Briefly explain what you are doing right now and why.",
        })
        context.ui.toast.show({
          title: "Forge Pilot",
          message: "Asked the agent to explain itself.",
          variant: "success",
        })
      } catch (error) {
        context.ui.toast.show({
          title: "Forge Pilot",
          message: `Failed to send prompt: ${errorMessage(error)}`,
          variant: "error",
        })
      }
    }

    const stop = async () => {
      const sessionID = currentSession()
      if (!sessionID) {
        context.ui.toast.show({ title: "Forge Pilot", message: "Open a session first.", variant: "warning" })
        return
      }
      try {
        const result = await context.client.session.interrupt({ sessionID })
        context.ui.toast.show({
          title: "Forge Pilot",
          message: result.interrupted ? "Interrupted the session." : "Nothing was running.",
          variant: result.interrupted ? "success" : "info",
        })
      } catch (error) {
        context.ui.toast.show({
          title: "Forge Pilot",
          message: `Failed to interrupt: ${errorMessage(error)}`,
          variant: "error",
        })
      }
    }

    const PilotPanel = (props: PilotPanelProps) => {
      const sessionID = () => props.panel.sessionID
      const activity = () => feeds()[sessionID()] ?? []
      const status = (): PilotStatus => {
        const known = statuses()[sessionID()]
        if (known) return known
        return context.data.session.status(sessionID()) === "running" ? "running" : "idle"
      }
      const pendingCount = () => pending()[sessionID()] ?? 0
      const contract = createMemo(() => contractSummary(contractsRaw(), sessionID()))
      const lessons = createMemo(() => lessonsSummary(lessonsRaw()))
      const graph = createMemo(() => graphSummary(graphRaw()))
      const verify = createMemo(() => verifySummary(verifyRaw(), sessionID()))
      const cost = () => {
        activity()
        try {
          return context.data.session.cost(sessionID()) ?? 0
        } catch {
          return 0
        }
      }
      const model = () => context.ui.model.current()
      const title = () => {
        activity()
        try {
          return context.data.session.get(sessionID())?.title
        } catch {
          return undefined
        }
      }
      const statusText = () => (status() === "running" ? "running" : status() === "retry" ? "retrying" : "idle")
      const statusColor = () =>
        status() === "running"
          ? context.theme.text.feedback.warning.base
          : status() === "retry"
            ? context.theme.text.feedback.error.base
            : context.theme.text.feedback.success.base

      return (
        <box flexDirection="column" gap={1} flexGrow={1}>
          <box flexDirection="row" gap={1}>
            <text fg={context.theme.text.feedback.info.base}>FORGE PILOT</text>
            <text fg={context.theme.text.muted}>·</text>
            <text fg={statusColor()}>{statusText()}</text>
            <text fg={context.theme.text.muted}>·</text>
            <text fg={context.theme.text.muted}>cost {formatCost(cost())}</text>
            <Show when={model()}>
              {(selected) => (
                <>
                  <text fg={context.theme.text.muted}>·</text>
                  <text fg={context.theme.text.muted}>
                    {selected().providerID}/{selected().modelID}
                    {selected().variant ? `#${selected().variant}` : ""}
                  </text>
                </>
              )}
            </Show>
          </box>
          <Show when={title()}>
            <text fg={context.theme.text.faint}>{truncate(title()!, 120)}</text>
          </Show>

          <scrollbox flexGrow={1} scrollY={true}>
            <box flexDirection="column" gap={1}>
              <Show when={contract()}>
                {(value) => (
                  <box flexDirection="column">
                    <text fg={context.theme.text.feedback.info.base}>
                      Contract {value().done}/{value().total}
                    </text>
                    <text fg={context.theme.text.muted}>{truncate(value().spec, 160)}</text>
                    <For each={value().criteria.slice(0, 12)}>
                      {(criterion, index) => (
                        <text fg={criterion.done ? context.theme.text.feedback.success.base : context.theme.text.base}>
                          {criterion.done ? "[x]" : "[ ]"} {index() + 1}. {truncate(criterion.text, 110)}
                          {criterion.done && criterion.evidence ? ` — ${truncate(criterion.evidence, 60)}` : ""}
                        </text>
                      )}
                    </For>
                    <Show when={value().criteria.length > 12}>
                      <text fg={context.theme.text.faint}>… and {value().criteria.length - 12} more criteria</text>
                    </Show>
                  </box>
                )}
              </Show>

              <Show when={graph()}>
                {(value) => (
                  <box flexDirection="column">
                    <text fg={context.theme.text.feedback.info.base}>Code graph</text>
                    <text fg={context.theme.text.muted}>
                      {value().files} files · {value().symbols} symbols · {value().calls} call edges
                      {value().truncated ? " · partial index" : ""}
                    </text>
                    <text fg={context.theme.text.faint}>
                      built {new Date(value().builtAt).toISOString().replace(/\.\d+Z$/, "Z")}
                    </text>
                  </box>
                )}
              </Show>

              <Show when={verify()}>
                {(value) => (
                  <box flexDirection="column">
                    <text fg={context.theme.text.feedback.info.base}>Verification</text>
                    <text
                      fg={
                        value().timedOut || !value().success
                          ? context.theme.text.feedback.error.base
                          : context.theme.text.feedback.success.base
                      }
                    >
                      {value().timedOut ? "TIMEOUT" : value().success ? "PASS" : "FAIL"}{" "}
                      {truncate(value().command, 100)} ({(value().durationMs / 1000).toFixed(2)}s)
                    </text>
                    <text fg={context.theme.text.muted}>
                      {value().criterion !== undefined
                        ? `criterion #${value().criterion} · ${value().recorded ? "evidence recorded" : "not recorded"}`
                        : "no criterion attached"}
                    </text>
                  </box>
                )}
              </Show>

              <Show when={lessons().approved > 0 || lessons().drafts.length > 0}>
                <box flexDirection="column">
                  <text fg={context.theme.text.feedback.info.base}>Lessons</text>
                  <text fg={context.theme.text.muted}>
                    {lessons().approved} approved · {lessons().drafts.length} draft(s) awaiting review
                  </text>
                  <For each={lessons().drafts.slice(0, 5)}>
                    {(draft) => <text fg={context.theme.text.feedback.warning.base}>- {truncate(draft.title, 110)}</text>}
                  </For>
                  <Show when={lessons().drafts.length > 5}>
                    <text fg={context.theme.text.faint}>… and {lessons().drafts.length - 5} more drafts</text>
                  </Show>
                </box>
              </Show>

              <Show when={pendingCount() > 0}>
                <text fg={context.theme.text.feedback.error.base}>
                  {pendingCount()} permission request(s) waiting
                </text>
              </Show>

              <box flexDirection="column">
                <text fg={context.theme.text.feedback.info.base}>Activity</text>
                <Show
                  when={activity().length > 0}
                  fallback={<text fg={context.theme.text.muted}>No tool calls yet in this session.</text>}
                >
                  <For each={activity().slice(-12)}>
                    {(item) => (
                      <box flexDirection="column">
                        <box flexDirection="row" gap={1}>
                          <text
                            fg={
                              item.status === "error"
                                ? context.theme.text.feedback.error.base
                                : item.status === "success"
                                  ? context.theme.text.feedback.success.base
                                  : context.theme.text.feedback.warning.base
                            }
                          >
                            {item.status === "error" ? "✗" : item.status === "success" ? "✓" : "…"}
                          </text>
                          <text fg={context.theme.text.base}>{item.name}</text>
                          <Show when={item.detail}>
                            <text fg={context.theme.text.muted}>{truncate(item.detail!, 120)}</text>
                          </Show>
                        </box>
                        <Show when={item.risk || item.error}>
                          <text fg={context.theme.text.feedback.error.base}>
                            {"  "}! {item.risk ?? truncate(item.error ?? "", 120)}
                          </text>
                        </Show>
                      </box>
                    )}
                  </For>
                </Show>
              </box>
            </box>
          </scrollbox>

          <text fg={context.theme.text.faint}>/pilot explain · /pilot stop · Ctrl+P → Forge Pilot</text>
        </box>
      )
    }

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "forge-pilot.open",
          title: "Forge Pilot: open panel",
          description: "Open the live supervision panel; /pilot explain and /pilot stop also work from the prompt",
          group: "Forge",
          palette: true,
          slash: { name: "pilot", arguments: true },
          run: (input) => {
            const argument = (input ?? "").trim().toLowerCase()
            if (argument === "explain") return explain()
            if (argument === "stop") return stop()
            openPilot()
          },
        },
        {
          id: "forge-pilot.explain",
          title: "Forge Pilot: ask the agent to explain",
          description: "Send a prompt asking the agent to explain what it is doing and why",
          group: "Forge",
          palette: true,
          run: () => explain(),
        },
        {
          id: "forge-pilot.stop",
          title: "Forge Pilot: stop the session",
          description: "Interrupt the current session",
          group: "Forge",
          palette: true,
          run: () => stop(),
        },
      ],
    }))

    const removeSlot = context.ui.slot({
      append: "session.panel",
      render: (panel) => (
        <Show when={panel.name === "forge.pilot"}>
          <PilotPanel panel={panel} />
        </Show>
      ),
    })

    return () => {
      clearInterval(timer)
      unsubscribe()
      removeSlot()
    }
  },
})
