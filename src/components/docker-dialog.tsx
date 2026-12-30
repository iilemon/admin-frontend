import {inventory,watchDockerViews} from "@/lib/docker-keys"
import { DockerUptime } from "@/components/docker-uptime"
import { DockerNetwork } from "@/components/docker-network"
import { fetcher, FetcherMethod } from "@/api/api"
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"

import { mergePage, type Inventory } from "@/lib/docker-inventory"
export { mergePage, type Inventory } from "@/lib/docker-inventory"

const timestamp = (seconds: number) => new Date(seconds * 1000).toLocaleString()

export function DockerDialog({ id, onClose }: { id: number; onClose: () => void }) {
    const { t } = useTranslation()
    // Keep private rows out of the global SWR cache. Closing the dialog or
    // losing access discards them, even if a request is still in flight.
    const [data, setData] = useState<Inventory | null>()
    useEffect(() => {
        let generation = 0
        let cached: Inventory | undefined
        setData(undefined)
        let timer: ReturnType<typeof setTimeout>
        async function refresh() {
            const active = ++generation
            clearTimeout(timer)
            if (document.hidden) {
                cached = undefined
                setData(undefined)
                return
            }
            try {
                const suffix = cached?.version ? `&version=${encodeURIComponent(cached.version)}` : ""
                const next = await fetcher<Inventory>(
                    FetcherMethod.GET,
                    `/api/v1/server/${id}/containers?patch=1&keys=1${suffix}`,
                )
                if (active !== generation) return
                try {
                    cached = mergePage(cached, inventory(next))
                } catch {
                    if (!cached) throw new Error("Invalid full page")
                    cached = undefined
                    setData(undefined)
                    const full = await fetcher<Inventory>(FetcherMethod.GET, `/api/v1/server/${id}/containers?keys=1`)
                    if (active !== generation) return
                    cached = mergePage(undefined, inventory(full))
                }
                setData(cached)
            } catch {
                if (active !== generation) return
                cached = undefined
                if (active === generation) setData(null)
            }
            if (active === generation) timer = setTimeout(refresh, 10000)
        }
        const unwatch=watchDockerViews(()=>{generation++;clearTimeout(timer);cached=undefined;setData(undefined)},refresh)
        void refresh()
        document.addEventListener("visibilitychange", refresh)
        return () => {
            unwatch()
            generation++
            document.removeEventListener("visibilitychange", refresh)
            clearTimeout(timer)
        }
    }, [id])

    return (
        <Dialog open onOpenChange={(open) => !open && onClose()}>
            <DialogContent className="max-w-3xl max-h-[85vh] overflow-auto">
                <DialogHeader>
                    <DialogTitle>{t("Docker.title")} · #{id}</DialogTitle>
                    <DialogDescription>{t("Docker.description")}</DialogDescription>
                </DialogHeader>
                <div role="status" className="text-sm">
                    {data === undefined && t("Loading")}
                    {data === null && t("Docker.failed")}
                    {data && data.status !== "ready" && (
                        <p className="font-medium">{t(`Docker.${data.status}`)}</p>
                    )}
                    {data?.polling && <p>{t("Docker.polling")}</p>}
                    {!!data?.updated_at && (
                        <p className="text-muted-foreground">
                            {t("Docker.updated")} · {timestamp(data.updated_at)}
                        </p>
                    )}
                </div>
                {!!data?.changes?.length && (
                    <section className="min-w-0">
                        <h3 className="font-medium">{t("Docker.recent")}</h3>
                        <ul className="max-h-36 overflow-auto text-sm">
                            {data.changes.map((event, index) => (
                                <li key={`${event.at}-${event.id}-${index}`} className="break-all py-1">
                                    <span className="text-muted-foreground">{timestamp(event.at)}</span>
                                    {" · "}{t(`Docker.${event.kind}`)} {event.name} · {event.id.slice(0, 12)}
                                </li>
                            ))}
                        </ul>
                    </section>
                )}
                {data?.containers?.length === 0 && <p>{t("Docker.empty")}</p>}
                {!!data?.containers?.length && (
                    <table className="table-fixed w-full text-left text-sm break-all">
                        <thead>
                            <tr className="border-b text-muted-foreground">
                                <th className="py-2">{t("Docker.name")} ({data.containers.length})</th>
                                <th>{t("Docker.image")}</th>
                                <th>{t("Docker.state")}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {data.containers.map((row) => (
                                <tr key={row.id} className="border-b">
                                    <td className="py-2 pr-2">
                                        {row.name}
                                        <code className="block text-xs text-muted-foreground" title={row.id}>
                                            {row.id.slice(0, 12)}
                                        </code>
                                    </td>
                                    <td className="py-2 pr-2">
                                        {row.image}
                                        <details className="mt-1 text-xs">
                                            <summary className="cursor-pointer text-muted-foreground">{t("Docker.networkDetails")}</summary>
                                            <DockerNetwork row={row} />
                                        </details>
                                    </td>
                                    <td>{[row.state, row.health].filter(Boolean).join(" · ")}<DockerUptime row={row} now={data.server_time} /></td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </DialogContent>
        </Dialog>
    )
}
