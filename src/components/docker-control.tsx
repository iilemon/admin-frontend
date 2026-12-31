import { ArrowRightLeft, ChevronRight, Cpu, MemoryStick, Play, Repeat2, RotateCcw, Square, Trash2 } from "lucide-react"
import { invalidateDockerViews, watchDockerViews } from "@/lib/docker-keys"
import { FetcherMethod, fetcher } from "@/api/api"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/hooks/useAuth"
import { currentHealth, type Container, type NodeView } from "@/hooks/useDockerFleet"
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import useSWR from "swr"

export function Visibility() {
    const { t } = useTranslation()
    const { profile } = useAuth()
    const { data, mutate } = useSWR<{ config: { docker_visibility?: string } }>("/api/v1/setting", null)
    const [busy, set] = useState(false)
    if (profile?.role !== 0 || !data?.config?.docker_visibility) return null
    return <label className="my-3 flex flex-wrap items-center gap-2 text-sm">{t("Docker.visibility")}
        <select className="rounded-md border bg-background p-2" disabled={busy} value={data.config.docker_visibility} onChange={async e => {
            const mode = e.target.value
            if (mode === "public" && !window.confirm(t("Docker.publish"))) return
            set(true)
            try {
                await fetcher(FetcherMethod.PATCH, "/api/v1/docker/visibility", { mode })
                invalidateDockerViews()
                await mutate()
            } catch { toast.error(t("Error")) } finally { set(false) }
        }}>{["hidden","authorized","public"].map(k => <option key={k} value={k}>{t("Docker." + k)}</option>)}</select>
    </label>
}

type Reply = { code: string; reason?: string; token?: string; before?: string; after?: string; compose?: boolean }
const composeReasons = new Set([
    "compose_labels", "compose_multiple", "compose_path", "compose_mismatch",
    "compose_yaml", "compose_variable", "compose_unsafe",
])
const edits = [
    { key: "port", icon: ArrowRightLeft, min: 1024, max: 65535 },
    { key: "policy", icon: Repeat2 },
    { key: "cpu", icon: Cpu, min: 10, max: 64000 },
    { key: "memory", icon: MemoryStick, min: 64, max: 1048576 },
]

type Target = { host: NodeView; row: Container }
type Receipt = { seq: number; node: number; target: string; action: string; code: string }
export type RegisterConfirmation = (target: Target, action: string) => ((code: string) => void) | undefined

// Confirmations outlive their dialogs. Never retain a token, form, or full row.
// A missing node after an authorized refresh revokes its receipts permanently.
export function useControlReceipts(nodes: NodeView[] | null | undefined) {
    const { profile } = useAuth()
    const { t } = useTranslation()
    const seq = useRef(0)
    const [items, setItems] = useState<Receipt[]>([])
    useEffect(() => watchDockerViews(() => setItems([]), () => {}), [])
    const allowed = useCallback((node: number) =>
        profile?.role === 0 && nodes?.some(n => n.id === node && n.manage === true && n.status === "ready"),
        [nodes, profile?.role])
    useEffect(() => {
        if (document.hidden) return
        setItems(old => {
            const next = old.filter(r => allowed(r.node))
            return next.length === old.length ? old : next
        })
    }, [allowed])
    const register: RegisterConfirmation = ({ host, row }, action) => {
        if (!allowed(host.id) || document.hidden || items.some(r => !r.code && r.node === host.id) ||
            items.filter(r => !r.code).length >= 8) return
        const receipt = { seq: ++seq.current, node: host.id, target: row.id.slice(0, 12), action, code: "" }
        // Keep every pending operation and evict the oldest settled result first.
        setItems(old => [receipt, ...old.filter(r => !r.code), ...old.filter(r => r.code)].slice(0, 8))
        return code => setItems(old => old.map(r => r === receipt ? { ...r, code } : r))
    }
    const notices = !document.hidden && items.filter(r => allowed(r.node)).map(r =>
        <div key={r.seq} role="status" className="flex items-center gap-2 rounded-md border p-2 text-sm">
            <span className="grow break-all">#{r.node} · {r.target} · {t("Docker.op." + r.action)} · {r.code ? t("Docker.op." + r.code) : t("Loading")}</span>
            {r.code && <Button size="sm" variant="ghost" onClick={() => setItems(old => old.filter(x => x.seq !== r.seq))}>{t("Close")}</Button>}
        </div>)
    return { register, notices }
}

function outcome(code: string) {
    return ["done", "reverted", "refused", "conflict", "uncertain"].includes(code) ? code : "uncertain"
}

function readOnlyReason({ host, row }: Target, role?: number) {
    if (role !== 0) return "needAdmin"
    if (host.manage !== true || host.status !== "ready") return "disabled"
    if (!["running", "exited"].includes(row.state)) return "wrongState"
    if (row.network_mode === "host" || row.network_mode?.startsWith("container:")) return "network"
}

export function canManage(target: Target, role?: number) {
    return !readOnlyReason(target, role)
}

export function Controls({ host, row, children, register }: Target & { children: ReactNode; register?: RegisterConfirmation }) {
    const { t } = useTranslation()
    const { profile } = useAuth()
    const label = (k: string) => t("Docker.op." + k)
    const reason = readOnlyReason({ host, row }, profile?.role)
    const health = currentHealth(row)
    const editBlocked = !!health && health !== "healthy"
    const running = row.state === "running"
    const bindings = Array.isArray(row.ports) ? row.ports.filter(p => p.PublicPort) : []
    const bridge = ["bridge", "default"].includes(row.network_mode ?? row.network ?? "")
    const binding = running && bridge && bindings.length === 1 && ["127.0.0.1", "::1"].includes(bindings[0].IP ?? "")
        && ["tcp", "udp"].includes(bindings[0].Type) ? bindings[0] : undefined
    const [action, choose] = useState("")
    const [value, change] = useState("")
    const [confirm, type] = useState("")
    const [busy, setBusy] = useState(false) // Disable repeat confirmation while a result is pending.
    const [reply, show] = useState<Reply>()
    const [seconds, tick] = useState(0)
    const until = useRef(0)
    const request = useRef(0)
    const preview = reply?.code === "preview"
    const edit = edits.find(e => e.key === action)
    const port = action === "port"
    const deleting = action === "delete"
    const valid = !edit || !editBlocked && (action === "policy" ? !!value :
        /^\d+$/.test(value) && Number(value) >= edit.min! && Number(value) <= edit.max! &&
        (!port || (!!binding && Number(value) !== binding.PublicPort)))

    function reset() {
        request.current++
        setBusy(false)
        show(undefined)
        type("")
        choose("")
        change("")
    }
    useEffect(() => {
        reset()
        document.addEventListener("visibilitychange", reset)
        return () => {
            request.current++
            document.removeEventListener("visibilitychange", reset)
        }
    }, [reason, profile?.id, editBlocked, binding?.PublicPort])
    useEffect(() => {
        if (!preview || busy) return
        const timer = window.setInterval(() => {
            const left = Math.ceil((until.current - Date.now()) / 1000)
            if (left <= 0) {
                show({ code: "expired" })
                type("")
            } else tick(left)
        }, 500)
        return () => window.clearInterval(timer)
    }, [preview, busy])

    async function send(next: string) {
        if (busy || reason || !valid || document.hidden) return
        if (preview && (!reply.token || until.current <= Date.now())) {
            show({ code: "expired" })
            return
        }
        const report = preview ? register?.({ host, row }, next) : undefined
        if (preview && register && !report) return show({ code: "unavailable" })
        choose(next)
        setBusy(true)
        const seq = ++request.current
        const deadline = Date.now() + 25000
        const task = new AbortController()
        const timeout = setTimeout(() => task.abort(), preview ? 50000 : 25000)
        try {
            const result = await fetcher<Reply>(FetcherMethod.POST, "/api/v1/server/" + host.id + "/containers/control", {
                action: next, id: row.id, name: row.name, old: next === "port" ? binding?.PublicPort : 0,
                value, token: reply?.token, confirm,
            }, task.signal)
            const code = outcome(result.code)
            report?.(code)
            if (seq !== request.current || document.hidden) return
            if (preview || result.code !== "preview") {
                return show({ code, reason: !preview && code === "refused" && composeReasons.has(result.reason ?? "") ? result.reason : undefined })
            }
            if (!result.token || deadline <= Date.now()) return show({ code: "expired" })
            until.current = deadline
            tick(Math.ceil((deadline - Date.now()) / 1000))
            show(result)
        } catch {
            report?.("uncertain")
            if (seq === request.current) show({ code: preview ? "uncertain" : "unavailable" })
        } finally {
            clearTimeout(timeout)
            if (seq === request.current) { setBusy(false); type("") }
        }
    }
    if (reason) return <>{children}<p className="border-t pt-3 text-xs text-muted-foreground">
        {t("Docker.read")} · {label(reason)}
    </p></>
    if (!action) return <>{children}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-sm">
            <strong>{label("actions")}</strong>
            <div className="flex gap-2">
                {running && <Button variant="outline" size="sm" onClick={() => send("restart")}><RotateCcw />{label("restart")}</Button>}
                <Button variant="outline" size="sm" onClick={() => send(running ? "stop" : "start")}>
                    {running ? <Square /> : <Play />}{label(running ? "stop" : "start")}
                </Button>
            </div>
        </div>
        <section className="min-w-0 text-sm">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-1">
                <strong>{label("edit")}</strong>
                {(editBlocked || row.compose) && <small className="text-muted-foreground">{label(editBlocked ? "health" : "syncFile")}</small>}
            </div>
            <div className="divide-y rounded-lg border">
                {edits.map(({key, icon: Icon, min, max}) => <button key={key}
                    className="flex w-full items-center gap-2 px-3 py-2.5 text-left hover:bg-muted disabled:cursor-not-allowed disabled:text-muted-foreground"
                    disabled={editBlocked || (key === "port" && !binding)} onClick={() => choose(key)}>
                    <Icon className="size-4 shrink-0 text-muted-foreground" />
                    {key === "port" ? t("Docker.bindings") : label(key)}
                    <span className="ml-auto text-right text-xs text-muted-foreground">
                        {key === "port" ? (binding ? <span className="rounded bg-amber-100 px-1.5 py-1 text-amber-900">{label("rebuild")}</span> : label("loopback"))
                            : min ? min + "–" + max : label("inPlace")}
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                </button>)}
            </div>
        </section>
        <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
            {label("stoppedOnly")}
            <Button variant="outline" size="sm" disabled={running} onClick={() => send("delete")}><Trash2 />{label("delete")}</Button>
        </div>
    </>
    const format = (v?: string) => port && binding
        ? (binding.IP === "::1" ? "[::1]" : binding.IP) + ":" + v + " → " + binding.PrivatePort + "/" + binding.Type
        : v || "—"
    const warning = deleting ? "loss" : port ? "interrupt" : "warn"
    return <section className="grid min-w-0 gap-4 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">{label(action)}</h3>
            {preview && !busy && <span className="rounded bg-amber-100 px-2 py-1 text-xs tabular-nums text-amber-900">
                {t("Docker.op.expires", { seconds })}
            </span>}
        </div>
        {reply && !preview ? <p role="status">{label(reply.reason || reply.code)}</p> : <>
            {preview ? <dl className="divide-y rounded-lg border">
                {[["before",reply.before],["after",reply.after]].map(([key, val], i) =>
                    <div key={key} className={"grid grid-cols-[28%_1fr] gap-2 p-3 " + (i ? "bg-emerald-500/10" : "")}>
                        <dt>{label(key!)}</dt><dd className="break-all font-mono text-xs">{format(val)}</dd>
                    </div>)}
            </dl> : edit && <>
                {port && <div className="flex flex-wrap justify-between gap-2 rounded-md bg-muted p-3">
                    {label("before")}<code>{format(String(binding?.PublicPort))}</code>
                </div>}
                {action === "policy" ? <select aria-label={label(action)} disabled={busy} className="rounded-md border bg-background p-2"
                    value={value} onChange={e => change(e.target.value)}>
                    {["","no","always","unless-stopped","on-failure"].map(k => <option key={k} value={k}>{k || "—"}</option>)}
                </select> : <Input autoFocus type="number" aria-label={label(action)} min={edit.min} max={edit.max}
                    placeholder={edit.min + "–" + edit.max} disabled={busy} value={value} onChange={e => change(e.target.value)} />}
            </>}
            <div className="space-y-1 rounded-lg bg-amber-500/10 p-3 text-xs leading-5 text-amber-900 dark:text-amber-200">
                {port && <strong className="block">{label("rebuild")}</strong>}
                {label(warning)} {edit && (reply?.compose ?? row.compose) && label("syncFile")}
            </div>
            {preview && deleting && <Input aria-label={label("loss")} placeholder={row.name} value={confirm} disabled={busy}
                onChange={e => type(e.target.value)} autoComplete="off" />}
            {preview && <p className="text-xs text-muted-foreground">{label("recheck")}</p>}
        </>}
        <div className="flex flex-wrap justify-end gap-2 border-t pt-3">
            {busy && <span role="status" className="mr-auto">{t("Loading")}</span>}
            <Button variant="outline" disabled={busy} onClick={() => preview && edit ? show(undefined) : reset()}>{label("back")}</Button>
            {(!reply || preview) && <Button variant={deleting ? "destructive" : "default"}
                disabled={busy || !valid || (preview && deleting && confirm !== row.name)} onClick={() => send(action)}>
                {label(preview ? (port ? "applyPort" : "apply") : "plan")}
            </Button>}
        </div>
    </section>
}
