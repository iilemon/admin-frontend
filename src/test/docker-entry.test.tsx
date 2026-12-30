import { useDockerEntry } from "@/components/docker-entry"
import { act, render, screen } from "@testing-library/react"
import { expect, test, vi } from "vitest"

const settings = vi.hoisted(() => ({ data: { config: {} as Record<string, boolean> }, error: false }))
vi.mock("swr", () => ({ default: (_: string, fetcher: unknown) => {
    expect(fetcher).toBeNull()
    return settings
} }))
vi.mock("@/components/docker-dialog", () => ({ DockerDialog: () => <p>inventory</p> }))

test("legacy or disabled settings hide the entry and revoke an open view", async () => {
    let open: ((id: number) => void) | undefined
    function Page() {
        const entry = useDockerEntry()
        open = entry.openDocker
        return <>{entry.dialog}</>
    }
    const view = render(<Page />)
    expect(open).toBeUndefined()
    expect(view.container.textContent).toBe("")
    settings.data.config.enable_docker_discovery = true
    view.rerender(<Page />)
    await act(async () => open?.(7))
    expect(await screen.findByText("inventory")).toBeTruthy()
    settings.error = true
    view.rerender(<Page />)
    expect(view.container.textContent).toBe("")
    settings.error = false
    settings.data.config.enable_docker_discovery = false
    view.rerender(<Page />)
    expect(open).toBeUndefined()
    expect(view.container.textContent).toBe("")
    view.unmount()
})
