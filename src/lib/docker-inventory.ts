import { fetcher, FetcherMethod } from "@/api/api"
import { inventory, watchDockerViews } from "./docker-keys"

// One bounded request at a time, including the plain GET after a bad patch.
// The picker is a one-shot read. Only the open server dialog polls for changes.
export function observeInventory(id: number, publish: (page?: Inventory | null) => void, poll = false) {
    let cached: Inventory | undefined
    let pending: AbortController | undefined
    let timer: ReturnType<typeof setTimeout>
    const path = "/api/v1/server/" + id + "/containers?"
    function cancel() {
        clearTimeout(timer)
        pending?.abort()
        pending = undefined
    }
    function clear() {
        cancel()
        cached = undefined
        publish()
    }
    function finish(page: Inventory | null) {
        cancel()
        cached = poll && page ? page : undefined
        publish(page)
        if (poll) timer = setTimeout(refresh, 10000)
    }
    async function refresh() {
        if (document.hidden) return clear()
        cancel()
        const task = new AbortController()
        pending = task
        timer = setTimeout(() => finish(null), 10000)
        const read = (query: string) => fetcher<Inventory>(FetcherMethod.GET, path + query, undefined, task.signal)
        try {
            const suffix = cached?.version ? "&version=" + encodeURIComponent(cached.version) : ""
            const raw = await read(poll ? "patch=1&keys=1" + suffix : "keys=1")
            if (task.signal.aborted) return
            let page: Inventory
            try {
                page = mergePage(cached, inventory(raw))
            } catch {
                if (!cached) throw new Error("Invalid initial page")
                cached = undefined
                publish()
                const full = await read("keys=1")
                if (task.signal.aborted) return
                page = mergePage(undefined, inventory(full))
            }
            finish(page)
        } catch {
            if (!task.signal.aborted) finish(null)
        }
    }
    const unwatch = watchDockerViews(clear, refresh)
    document.addEventListener("visibilitychange", refresh)
    publish()
    void refresh()
    return () => {
        unwatch()
        cancel()
        document.removeEventListener("visibilitychange", refresh)
    }
}

export interface Inventory {
    server_time?: number
    manage?: boolean
    base?: string
    removed?: string[]
    edits?: Record<string, [string, string, string]>
    keep?: number
    status: "ready" | "pending" | "error" | "stale" | "disabled" | "unavailable" | "offline"
    updated_at: number
    version?: string
    unchanged?: boolean
    polling?: boolean
    containers: Array<{
        id: string
        name: string
        image: string
        created?: number
        started?: number
        state: string
        compose?: boolean
        health?: string
        network_mode?: string
        ports?: "limit" | { IP?: string; PrivatePort: number; PublicPort?: number; Type: string }[]
        network?: string
        published?: string
    }> | null
    changes: Array<{
        id: string
        name: string
        kind: "added" | "changed" | "rebuilt" | "removed"
        at: number
    }> | null
}
type Row = NonNullable<Inventory["containers"]>[number]
export function mergePage(prior: Inventory | undefined, next: Inventory): Inventory {
    if (next.status !== "ready") {
        return { status: next.status, polling: next.polling, updated_at: next.updated_at, containers: null, changes: null }
    }
    if ((next.containers?.length ?? 0) > 512 || (next.changes?.length ?? 0) > 20 ||
        (next.removed?.length ?? 0) > 512 || Object.keys(next.edits ?? {}).length > 512) throw new Error("Oversized inventory")
    if (next.unchanged) {
        if (!prior?.version || prior.version !== next.version || next.base) throw new Error("Invalid version")
        return { ...next, containers: prior.containers, changes: prior.changes }
    }
    const incoming = next.containers?.map(r => ({ ...r })) ?? []
    for (const [i, row] of incoming.entries()) {
        if (!row.image.startsWith("^")) continue
        const j = Number(row.image.slice(1))
        if (!Number.isInteger(j) || j < 0 || j >= i || row.image !== "^" + j) throw new Error("Bad reference")
        const source = incoming[j]
        row.image = source.image
    }
    if (!next.base) {
        if (!Array.isArray(next.containers) || new Set(incoming.map(r => r.id)).size !== incoming.length ||
            new Set(incoming.map(r => r.name)).size !== incoming.length || next.removed || next.edits || next.keep) throw new Error("Missing base")
        return { ...next, containers: next.containers ? incoming : null }
    }
    if (!prior?.containers || prior.version !== next.base || !next.version || next.base === next.version) {
        throw new Error("Inventory out of sync")
    }
    const rows = new Map<string, Row>(prior.containers.map(row => [row.id, row]))
    const touched = new Set<string>()
    function once(id: string) {
        if (!id || touched.has(id)) throw new Error("Repeated operation")
        touched.add(id)
    }
    for (const id of next.removed ?? []) {
        once(id)
        if (!rows.delete(id)) throw new Error("Unknown deletion")
    }
    for (const [id, edit] of Object.entries(next.edits ?? {})) {
        once(id)
        const old = rows.get(id)
        if (!old || edit.length !== 3 || !edit[0] || !edit[1]) throw new Error("Invalid edit")
        rows.set(id, { ...old, name: edit[0], state: edit[1], health: edit[2] || undefined })
    }
    for (const row of incoming) {
        once(row.id)
        rows.set(row.id, row)
    }
    const list = Array.from(rows.values()).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
    const keep = next.keep ?? 0
    if (rows.size > 512 || new Set(list.map(r => r.name)).size !== list.length ||
        !Number.isInteger(keep) || keep < 0 || keep > (prior.changes?.length ?? 0)) throw new Error("Invalid patch")
    const changes = [...(next.changes ?? []), ...(prior.changes ?? []).slice(0, keep)]
    if (changes.length > 20) throw new Error("History overflow")
    return { ...next, containers: list, changes, base: undefined, removed: undefined, edits: undefined, keep: undefined }
}
