import { inventory } from "@/lib/docker-keys"
import { mergePage, observeDocker, type Inventory } from "@/lib/docker-inventory"
import { useEffect, useRef, useState } from "react"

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
        const path = "/api/v1/docker/containers?" + (after ? "after=" + after + "&" : "") + "keys=1"
        const response = await fetch(path, {
            signal, credentials: "same-origin", cache: "no-store", redirect: "error",
            headers: hints ? { "X-Nezha-Inventory": hints } : {},
        })
        if (!response.ok) throw new Error("denied")
        const { success, data: raw }: { success: boolean; data: Batch } = await response.json()
        const data = inventory(raw)
        if (!success || data.disabled || !Array.isArray(data.nodes) || data.nodes.length > 32) throw new Error("unavailable")
        for (const n of data.nodes) {
            if (!Number.isSafeInteger(n.id) || n.id <= after) throw new Error("invalid order")
            after = n.id
            try {
                result.push({ ...mergePage(old.get(n.id), n), id: n.id, name: n.name })
            } catch {
                if (!previous.length || signal.aborted) throw new Error("invalid inventory")
                return readFleet([], signal)
            }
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
    const refresh = useRef<() => void>(() => {})
    useEffect(() => {
        const observer = observeDocker<NodeView[]>((signal, previous) => {
            setBusy(true)
            return readFleet(previous ?? [], signal)
        }, rows => {
            setNodes(rows)
            setUpdated(rows ? new Date() : undefined)
            setBusy(false)
        }, 30000, 15000)
        refresh.current = observer.refresh
        return observer.close
    }, [])
    return { nodes, updated, busy, refresh: () => { refresh.current() } }
}
