import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import en from "@/locales/en/docker.json"
import zh from "@/locales/zh-CN/docker.json"
import i18n from "i18next"
import { Container } from "lucide-react"
import { lazy, Suspense, useState } from "react"
import { useTranslation } from "react-i18next"
import useSWR from "swr"

function register() {
    i18n.addResourceBundle("en-US", "translation", en, true, false)
    i18n.addResourceBundle("zh-CN", "translation", zh, true, false)
}
if (i18n.isInitialized) register()
else i18n.on("initialized", register)

const Dialog = lazy(() => import("./docker-dialog").then(m => ({ default: m.DockerDialog })))

// Subscribe to Root's existing settings cache. Never probe an old panel.
export function useDockerEnabled() {
    const { data, error } = useSWR<{ config?: { enable_docker_discovery?: boolean } }>("/api/v1/setting", null)
    return !error && data?.config?.enable_docker_discovery === true
}

export function DockerItem({ id, open }: { id: number; open?: (id: number) => void }) {
    const { t } = useTranslation()
    if (!open) return null
    return (
        <DropdownMenuItem onSelect={() => open(id)}>
            <Container className="h-4 w-4" />
            {t("Docker.title")}
        </DropdownMenuItem>
    )
}

export function useDockerEntry() {
    const enabled = useDockerEnabled()
    const [id, select] = useState<number | null>(null)
    if (!enabled && id !== null) select(null)
    return {
        openDocker: enabled ? select : undefined,
        dialog: enabled && id !== null && (
            <Suspense fallback={null}>
                <Dialog key={id} id={id} onClose={() => select(null)} />
            </Suspense>
        ),
    }
}
