import { csrfHeaders, FetcherMethod } from "@/api/api"
import { inventory, watchDockerViews } from "./docker-keys"

// Avoid redirects, shared caches and error strings derived from private bodies.
export async function dockerRequest<T>(path: string, signal: AbortSignal, headers: Record<string,string> = {}, body?: object): Promise<T> {
    const response = await fetch(path, {
        mode: "same-origin", cache: "no-store", redirect: "error", signal,
        method: body ? "POST" : "GET",
        headers: body ? { ...headers, "Content-Type": "application/json", ...csrfHeaders(FetcherMethod.POST, path) } : headers,
        body: JSON.stringify(body),
    })
    const result = response.ok && await response.json()
    if (result.success !== true || signal.aborted) throw new Error("Unavailable")
    return result.data
}

// One in-flight read, one timer and one authorized base per open view.
// Hiding or revoking a view drops its base. Even an unresponsive fetch
// cannot block the next cycle or restore data after the deadline.
export function observeDocker<T>(
    read: (signal: AbortSignal, previous?: T) => Promise<T>,
    publish: (page?: T | null) => void,
    period: number,
    timeout = 10000,
) {
    let cached: T | undefined
    let pending: AbortController | undefined
    let timer: ReturnType<typeof setTimeout>
    function cancel() {
        clearTimeout(timer)
        pending?.abort()
        pending = undefined
    }
    function finish(page?: T | null) {
        cancel()
        cached = period ? page ?? undefined : undefined
        publish(page)
        if (period && page !== undefined) timer = setTimeout(refresh, period)
    }
    function clear() { finish() }
    async function refresh() {
        if (document.hidden) return clear()
        cancel()
        const task = new AbortController()
        pending = task
        timer = setTimeout(() => finish(null), timeout)
        try {
            const page = await read(task.signal, cached)
            if (!task.signal.aborted) finish(page)
        } catch {
            if (!task.signal.aborted) finish(null)
        }
    }
    const unwatch = watchDockerViews(clear, refresh)
    document.addEventListener("visibilitychange", refresh)
    void refresh()
    function close() {
        unwatch()
        cancel()
        document.removeEventListener("visibilitychange", refresh)
    }
    return { refresh, close }
}

export function observeInventory(id: number, publish: (page?: Inventory | null) => void) {
    return observeDocker<Inventory>(async signal => {
        const raw = await dockerRequest<Inventory>("/api/v1/server/" + id + "/containers?keys=1", signal)
        return mergePage(undefined, inventory(raw))
    }, publish, 0).close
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
