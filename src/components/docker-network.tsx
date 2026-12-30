import type { Container } from "@/hooks/useDockerFleet"
import { useTranslation } from "react-i18next"

export function DockerNetwork({ row, grid }: { row: Container; grid?: boolean }) {
    const { t } = useTranslation()
    const missing = t("Docker.unreported")
    const ports = row.ports
    const summary = row.published === "limit" ? t("Docker.limit")
        : row.published !== undefined ? t("Docker.count", { count: Number(row.published) }) : missing
    return <dl className={grid ? "contents" : "min-w-0 space-y-3 text-sm"}>
        <div className={grid ? "min-w-0 space-y-1" : "grid grid-cols-[30%_minmax(0,1fr)] gap-2"}>
            <dt className="text-muted-foreground">{t("Docker.network")}</dt>
            <dd className="break-all font-mono text-xs leading-5">{row.network_mode || row.network || missing}</dd>
        </div>
        <div className={grid ? "min-w-0 space-y-1" : "grid grid-cols-[30%_minmax(0,1fr)] gap-2"}>
            <dt className="text-muted-foreground">{t("Docker.bindings")}</dt>
            <dd className="min-w-0 space-y-1">
                {ports === "limit" ? t("Docker.limit") : !ports ? summary :
                    !ports.length ? t("Docker.noBindings") : ports.map((b, i) => {
                        const ip = b.IP?.includes(":") ? "[" + b.IP + "]" : b.IP || missing
                        return <div className="flex flex-wrap gap-x-1.5 font-mono text-xs leading-5" key={i}>
                            {b.PublicPort ? <span className="break-all">{ip}:{b.PublicPort} →</span>
                                : <span className="text-muted-foreground">{t("Docker.exposed")}</span>}
                            <span>{b.PrivatePort}/{b.Type}</span>
                        </div>
                    })}
            </dd>
        </div>
    </dl>
}
