import { createAlertRule, updateAlertRule } from "@/api/alert-rule"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { IconButton } from "@/components/xui/icon-button"
import { useAuth } from "@/hooks/useAuth"
import { useNotification } from "@/hooks/useNotfication"
import { useServer } from "@/hooks/useServer"
import { ModelAlertRule, ModelRule } from "@/types"
import { Bell } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { KeyedMutator } from "swr"

import { useDockerEnabled } from "./docker-entry"

const defaults = { stopped: 60, unhealthy: 180, restart: 300, missing: 120, engine: 120 }
type Kind = keyof typeof defaults
interface Props {
    data?: ModelAlertRule
    mutate: KeyedMutator<ModelAlertRule[]>
}
type Condition = { kind: Kind; name?: string; image?: string; count?: number }

export function DockerAlert(props: Props) {
    const { t } = useTranslation()
    const { profile } = useAuth()
    const enabled = useDockerEnabled()
    const [open, setOpen] = useState(false)
    if (!enabled || profile?.role !== 0) return null
    return (
        <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
                {props.data ? <IconButton variant="outline" icon="edit" /> :
                    <Button variant="outline" size="sm"><Bell className="size-4" />{t("Docker.alert")}</Button>}
            </DialogTrigger>
            {open && <Editor {...props} close={() => setOpen(false)} />}
        </Dialog>
    )
}

function Editor({ data, mutate, close }: Props & { close: () => void }) {
    const { t } = useTranslation()
    const { servers = [] } = useServer()
    const { notifierGroup } = useNotification()
    const rule = data?.rules[0] as (ModelRule & { docker: Condition }) | undefined
    const initial = rule?.docker.kind ?? "stopped"
    const [kind, setKind] = useState<Kind>(initial)
    const [sid, server] = useState(Object.keys(rule?.ignore ?? {})[0] ?? "")
    const [gid, group] = useState(data ? String(data.notification_group_id) : "")
    const [busy, setBusy] = useState(false)
    const choices = (label: string, value: string, change: (v: string) => void, items: [string, string][]) => (
        <div className="grid gap-2">
            <Label>{label}</Label>
            <Select value={value} onValueChange={change}>
                <SelectTrigger aria-label={label} className="w-full"><SelectValue placeholder={label} /></SelectTrigger>
                <SelectContent>{items.map(([id, text]) => <SelectItem key={id} value={id}>{text}</SelectItem>)}</SelectContent>
            </Select>
        </div>
    )
    return (
        <DialogContent className="max-h-[90dvh] overflow-auto sm:max-w-xl">
            <DialogHeader>
                <DialogTitle>{t("Docker.alert")}</DialogTitle>
                <DialogDescription>{t("Docker.notice")}</DialogDescription>
            </DialogHeader>
            <form className="grid gap-4" onSubmit={async e => {
                e.preventDefault()
                if (!sid || !gid || busy) return
                const form = new FormData(e.currentTarget)
                const docker: Condition = { kind }
                if (kind !== "engine") {
                    docker.name = String(form.get("container")).trim()
                    docker.image = String(form.get("image")).trim()
                }
                if (kind === "restart") docker.count = Number(form.get("count"))
                const payload = {
                    name: String(form.get("name")).trim(),
                    enable: form.has("enabled"),
                    trigger_mode: 1, notification_group_id: Number(gid),
                    fail_trigger_tasks: [], recover_trigger_tasks: [],
                    rules: [{ type: "docker", cover: 1, ignore: { [sid]: true }, duration: Number(form.get("duration")), docker }],
                }
                setBusy(true)
                try {
                    if (data) await updateAlertRule(data.id, payload)
                    else await createAlertRule(payload)
                    close()
                    void mutate()
                } catch {
                    toast.error(t("Error"))
                } finally {
                    setBusy(false)
                }
            }}>
                <Label className="grid gap-2">{t("Name")}<Input name="name" required maxLength={100} defaultValue={data?.name} /></Label>
                <div className="grid gap-4 sm:grid-cols-2">
                    {choices(t("Docker.node"), sid, server, servers.map(s => [String(s.id), s.name + " #" + s.id]))}
                    {choices(t("NotifierGroup"), gid, group, (notifierGroup ?? []).map(n => [String(n.group.id), n.group.name]))}
                    {choices(t("Docker.condition"), kind, v => setKind(v as Kind), Object.keys(defaults).map(k => [k, t("Docker.event." + k)]))}
                    <Label className="grid gap-2">{t(kind === "restart" ? "Docker.window" : "Docker.seconds")}
                        <Input key={kind} name="duration" type="number" min={3} max={kind === "restart" ? 3600 : 86400} required defaultValue={initial === kind ? rule?.duration ?? defaults[kind] : defaults[kind]} />
                    </Label>
                    {kind === "restart" && <Label className="grid gap-2">{t("Docker.times")}<Input name="count" type="number" required min={1} max={16} defaultValue={rule?.docker.count ?? 3} /></Label>}
                    {kind !== "engine" && <>
                        <Label className="grid gap-2">{t("Docker.containerFilter")}<Input name="container" maxLength={255} defaultValue={rule?.docker.name} placeholder={t("Docker.exact")} /></Label>
                        <Label className="grid gap-2">{t("Docker.imageFilter")}<Input name="image" maxLength={512} defaultValue={rule?.docker.image} placeholder={t("Docker.exact")} /></Label>
                    </>}
                </div>
                <p className="text-sm text-muted-foreground">{t("Docker.help." + kind)}</p>
                <DialogFooter className="items-center gap-4">
                    <Label className="mr-auto flex items-center gap-2"><input type="checkbox" name="enabled" defaultChecked={data?.enable ?? false} />{t("Enable")}</Label>
                    <Button type="submit" disabled={!sid || !gid || busy}>{t("Docker.save")}</Button>
                </DialogFooter>
            </form>
        </DialogContent>
    )
}
