import {inventory,watchDockerViews} from "@/lib/docker-keys"
import { mergePage, type Inventory } from "@/lib/docker-inventory"
import { useEffect, useState } from "react"

export type NodeView = Inventory & { id: number; name: string }
type Batch = { nodes: NodeView[]; next?: number; disabled?: boolean }
export type Container = NonNullable<Inventory["containers"]>[number]

export function currentHealth(row: Container) {
    return row.state === "running" ? row.health : undefined
}

export function attention(row: Container) {
    return currentHealth(row) === "unhealthy" || ["dead", "restarting"].includes(row.state)
}

// Replace the authorization manifest on every successful cycle. A missing
// node is never retained, even if the server still has a cached patch.
export async function readFleet(previous: NodeView[], signal: AbortSignal): Promise<NodeView[]> {
    const old = new Map(previous.map(node => [node.id, node]))
    const result: NodeView[] = []
    let after = 0
    do {
        const hints = previous.filter(n => n.id > after && n.version).slice(0, 32)
            .map(n => n.id + ":" + n.version).join(",")
        const path = "/api/v1/docker/containers" + (after ? "?after=" + after : "") + (after ? "&keys=1" : "?keys=1")
        const response = await fetch(path, {
            signal, credentials: "same-origin", cache: "no-store", redirect: "error",
            headers: hints ? { "X-Nezha-Inventory": hints } : {},
        })
        if (!response.ok) throw new Error("denied")
        const { success, data:raw }: { success: boolean; data: Batch } = await response.json()
        const data=inventory(raw)
        if (!success || data.disabled || !Array.isArray(data.nodes) || data.nodes.length > 32) throw new Error("unavailable")
        for (const n of data.nodes) {
            if (!Number.isSafeInteger(n.id) || n.id <= after) throw new Error("invalid order")
            after = n.id
            let view: Inventory
            try {
                view = n.status === "ready" ? mergePage(old.get(n.id), n) :
                    { status: n.status, updated_at: n.updated_at, containers: null, changes: null }
            } catch {
                if (!previous.length) throw new Error("invalid inventory")
                return readFleet([], signal)
            }
            result.push({ ...view, id: n.id, name: n.name })
        }
        if (!data.next) break
        if (!data.nodes.length || data.next !== after || signal.aborted) throw new Error("invalid cursor")
    } while (!signal.aborted)
    return result
}

export function useDockerFleet() {
    const [nodes, setNodes] = useState<NodeView[] | null>()
    const [busy, setBusy] = useState(false)
    const [updated, setUpdated] = useState<Date>()
    const [sequence, setSequence] = useState(0)
    const [cache] = useState(() => ({ rows: [] as NodeView[] }))
    useEffect(() => {
        let pending: AbortController | undefined
        let timer: ReturnType<typeof setTimeout>
        function cancel() {
            clearTimeout(timer)
            pending?.abort()
            pending = undefined
        }
        async function refresh() {
            cancel()
            if (document.hidden) {
                cache.rows = []
                setNodes(undefined)
                setUpdated(undefined)
                return
            }
            const task = new AbortController()
            pending = task
            setBusy(true)
            const timeout = setTimeout(() => task.abort(), 15000)
            try {
                const rows = await readFleet(cache.rows, task.signal)
                if (pending !== task) return
                if (task.signal.aborted) throw new Error("timeout")
                cache.rows = rows
                setNodes(rows)
                setUpdated(new Date())
            } catch {
                if (pending !== task) return
                cache.rows = []
                setNodes(null)
                setUpdated(undefined)
            } finally {
                clearTimeout(timeout)
                if (pending === task) {
                    setBusy(false)
                    timer = setTimeout(refresh, 30000)
                }
            }
        }
        const unwatch=watchDockerViews(()=>{cancel();cache.rows=[];setNodes(undefined);setUpdated(undefined)},refresh)
        void refresh()
        document.addEventListener("visibilitychange", refresh)
        return () => {
            unwatch()
            cancel()
            document.removeEventListener("visibilitychange", refresh)
        }
    }, [sequence, cache])
    return { nodes, updated, busy, refresh: () => setSequence(v => v + 1) }
}
