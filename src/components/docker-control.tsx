import {invalidateDockerViews} from "@/lib/docker-keys"
import { FetcherMethod, fetcher } from "@/api/api"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/hooks/useAuth"
import type { Container, NodeView } from "@/hooks/useDockerFleet"
import { useEffect, useState } from "react"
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
type Reply = { code: string; token?: string; before?: string; after?: string; compose?: boolean }
export function Controls({ host, row }: { host: NodeView; row: Container }) {
    const { t } = useTranslation()
    const { profile } = useAuth()
    const label = (k: string) => t("Docker.op." + k)
    const running = row.state === "running"
    const [action, choose] = useState("")
    const [value, change] = useState("")
    const [old, port] = useState("")
    const [confirm, type] = useState("")
    const [busy, set] = useState(false)
    const [reply, show] = useState<Reply>()
    useEffect(() => {
        const reset = () => { show(undefined); type("") }
        document.addEventListener("visibilitychange",reset)
        return () => document.removeEventListener("visibilitychange",reset)
    }, [])
    const editable = ["memory","cpu","port"].includes(action)
    const preview = reply?.code === "preview"
    const send = async () => {
        set(true)
        try {
            const r = await fetcher<Reply>(FetcherMethod.POST, "/api/v1/server/" + host.id + "/containers/control", {
                action, id: row.id, name: row.name, old: Number(old), value, token: reply?.token, confirm,
            })
            show(document.hidden ? undefined : r)
        } catch { show({code:"unavailable"}) } finally { set(false); type("") }
    }
    const kind = row.compose ? "Compose" : row.compose === false ? "Docker Run" : label("unknown")
    if (profile?.role !== 0 || !host.manage || (!running && row.state !== "exited")) return <p className="text-xs text-muted-foreground">{kind} · {t("Docker.read")}</p>
    return <section className="grid gap-2 rounded-lg border p-3 text-sm">
        <strong>{kind}</strong>
        <select aria-label={label("select")} className="rounded-md border bg-background p-2" disabled={busy} value={action} onChange={e => {
            choose(e.target.value); change(""); port(""); show(undefined); type("")
        }}>
            <option value="">{label("select")}</option>
            {[...(running ? ["stop","restart","port"] : ["start","delete"]), "policy","cpu","memory"].map(k => <option key={k} value={k}>{label(k)}</option>)}
        </select>
        {action === "policy" && <select aria-label={label(action)} disabled={busy || preview} className="rounded-md border bg-background p-2" value={value} onChange={e=>change(e.target.value)}>
            {["","no","always","unless-stopped","on-failure"].map(k=><option key={k} value={k}>{k || "—"}</option>)}
        </select>}
        {action === "port" && <Input type="number" placeholder={label("old")} disabled={busy || preview} value={old} onChange={e=>port(e.target.value)} />}
        {editable && <Input type="number" disabled={busy || preview} placeholder={label(action)} value={value} onChange={e=>change(e.target.value)} />}
        {reply && <div role="status">{label(reply.code)} {preview && <p>{label(action)} · {reply.before} → {reply.after} · {label("warn")}</p>}</div>}
        {preview && action === "delete" && <label>{label("loss")}<Input value={confirm} onChange={e=>type(e.target.value)} autoComplete="off" /></label>}
        {action && <Button variant={action==="delete"?"destructive":"outline"} disabled={busy || (preview && action==="delete" && confirm!==row.name) || ((editable||action==="policy")&&!value) || (action==="port"&&!old)} onClick={send}>
            {label(preview ? "apply" : "plan")}
        </Button>}
    </section>
}
