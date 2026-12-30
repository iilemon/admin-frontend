import { DockerDialog, mergePage } from "@/components/docker-dialog"
import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, test, vi } from "vitest"

const fetcher = vi.hoisted(() => vi.fn())
vi.mock("@/api/api", () => ({ fetcher, FetcherMethod: { GET: "GET" } }))
vi.mock("react-i18next", () => ({
    useTranslation: () => ({ t: (key: string) => key }),
    initReactI18next: { type: "3rdParty", init: () => undefined },
}))

afterEach(() => {
    cleanup()
    vi.useRealTimers()
    fetcher.mockReset()
})

test("refreshes the selected server, drops private rows on denial and stops on close", async () => {
    vi.useFakeTimers()
    fetcher.mockResolvedValueOnce({
        status: "error",
        updated_at: 100,
        containers: [{ name: "api", id: "abcdef", image: "app:v1", state: "running", health: "healthy" }],
        changes: [{ name: "api", id: "abcdef", kind: "rebuilt", at: 100 }],
    }).mockRejectedValueOnce(new Error("denied"))
    const view = render(<DockerDialog id={7} onClose={vi.fn()} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(fetcher).toHaveBeenCalledWith("GET", "/api/v1/server/7/containers?patch=1")
    expect(screen.getByText("Docker.error")).toBeTruthy()
    expect(screen.getByText("running · healthy")).toBeTruthy()
    expect(screen.getByText(/Docker.rebuilt/)).toBeTruthy()
    await act(async () => { await vi.advanceTimersByTimeAsync(10000) })
    expect(screen.getByText("Docker.failed")).toBeTruthy()
    expect(screen.queryByText("app:v1")).toBeNull()
    view.unmount()
    await vi.advanceTimersByTimeAsync(30000)
    expect(fetcher).toHaveBeenCalledTimes(2)
})

test.each(["disabled", "offline", "unavailable", "pending", "stale"])("renders %s separately from empty", async (status) => {
    fetcher.mockResolvedValue({ status, containers: null })
    render(<DockerDialog id={42} onClose={vi.fn()} />)
    expect(await screen.findByText(`Docker.${status}`)).toBeTruthy()
    expect(screen.queryByText("Docker.empty")).toBeNull()
})

test("uses versions only while the same authorized snapshot is available", async () => {
    vi.useFakeTimers()
    const path = "/api/v1/server/7/containers?patch=1"
    fetcher.mockResolvedValueOnce({
        status: "ready", version: "v1", containers: [{ name: "web", id: "abc", image: "app:v2", state: "running" }],
    }).mockResolvedValueOnce({
        status: "stale", version: "v1", unchanged: true, containers: null, polling: true,
    }).mockRejectedValueOnce(new Error("denied"))
      .mockResolvedValueOnce({ status: "ready", version: "v2", containers: [] })
    render(<DockerDialog id={7} onClose={vi.fn()} />)
    const tick = () => act(async () => { await vi.advanceTimersByTimeAsync(10000) })
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    await tick()
    expect(fetcher).toHaveBeenLastCalledWith("GET", path + "&version=v1")
    expect(screen.getByText("app:v2")).toBeTruthy()
    expect(screen.getByText("Docker.stale")).toBeTruthy()
    expect(screen.getByText("Docker.polling")).toBeTruthy()
    await tick()
    expect(screen.queryByText("app:v2")).toBeNull()
    await tick()
    expect(fetcher).toHaveBeenLastCalledWith("GET", path)
    expect(screen.getByText("Docker.empty")).toBeTruthy()
})

test("restores identities and applies changes without mutating the base", () => {
    const row = { id: "a", name: "app", state: "running", image: "repo" }
    const full = mergePage(undefined, { version: "1", status: "ready", updated_at: 1, changes: null,
        containers: [row, { ...row, id: "b", name: "other", image: "^0" }] })
    expect(full.containers?.[1]?.image).toBe("repo")
    const patch = { status: "ready" as const, updated_at: 2, base: "1", version: "2",
        containers: [{ ...row, id: "c" }], removed: ["a"], changes: null }
    const after = mergePage(full, { ...patch, edits: { b: ["renamed", "paused", "starting"] } })
    expect(after.containers?.map(r => [r.id, r.name])).toEqual([["c", "app"], ["b", "renamed"]])
    expect(after.containers?.[1]?.health).toBe("starting")
    expect(full.containers?.[1]?.name).toBe("other")
    expect(() => mergePage(after, patch)).toThrow()
    expect(() => mergePage(full, { ...patch, removed: ["x"] })).toThrow()
    expect(() => mergePage(full, { ...patch, edits: { a: ["x", "running", ""] } })).toThrow()
    expect(() => mergePage(undefined, { ...full, containers: [{ ...row, image: "^0" }] })).toThrow()
})

test("a broken delta refetches without a version and denial clears the page", async () => {
    vi.useFakeTimers()
    fetcher.mockResolvedValueOnce({ status: "ready", version: "1", containers: [
        { id: "a", name: "secret", state: "running", image: "repo" },
    ] }).mockResolvedValueOnce({ status: "ready", base: "lost", version: "3" })
        .mockRejectedValueOnce(new Error("denied"))
    render(<DockerDialog id={3} onClose={vi.fn()} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(screen.getByText("secret")).toBeTruthy()
    await act(async () => { await vi.advanceTimersByTimeAsync(10000) })
    expect(fetcher).toHaveBeenLastCalledWith("GET", "/api/v1/server/3/containers")
    expect(screen.queryByText("secret")).toBeNull()
    expect(screen.getByText("Docker.failed")).toBeTruthy()
})

test("distinguishes a successful empty inventory", async () => {
    fetcher.mockResolvedValue({ status: "ready", containers: [] })
    render(<DockerDialog id={42} onClose={vi.fn()} />)
    expect(await screen.findByText("Docker.empty")).toBeTruthy()
})
