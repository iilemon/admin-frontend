import { useMainStore } from "@/hooks/useMainStore"
import { lazy, Suspense } from "react"
import { Navigate } from "react-router-dom"
import { useDockerEnabled } from "./docker-entry"

const Fleet = lazy(() => import("@/routes/containers"))

export function DockerRoute() {
    const enabled = useDockerEnabled()
    const user = useMainStore(store => store.profile)
    if (!enabled || !user) return <Navigate to="/dashboard" replace />
    return <Suspense fallback={null}><Fleet key={user.id + "/" + user.role} /></Suspense>
}
