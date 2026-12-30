import { DockerNetwork } from "@/components/docker-network"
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
    expect(fetcher).toHaveBeenCalledWith("GET", "/api/v1/server/7/containers?patch=1&keys=1", undefined, expect.any(AbortSignal))
    expect(screen.getByText("Docker.error")).toBeTruthy()
    expect(screen.queryByText("running · healthy")).toBeNull()
    expect(screen.queryByText(/Docker.rebuilt/)).toBeNull()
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
    const path = "/api/v1/server/7/containers?patch=1&keys=1"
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
    expect(fetcher).toHaveBeenLastCalledWith("GET", path + "&version=v1", undefined, expect.any(AbortSignal))
    expect(screen.queryByText("app:v2")).toBeNull()
    expect(screen.getByText("Docker.stale")).toBeTruthy()
    expect(screen.getByText("Docker.polling")).toBeTruthy()
    await tick()
    expect(screen.queryByText("app:v2")).toBeNull()
    await tick()
    expect(fetcher).toHaveBeenLastCalledWith("GET", path, undefined, expect.any(AbortSignal))
    expect(screen.getByText("Docker.empty")).toBeTruthy()
})

test("uses fresh server time with unchanged rows and hides unavailable times", async () => {
    vi.useFakeTimers()
    const row = { name: "web", id: "abc", image: "app", state: "running", created: 100, started: 110 }
    fetcher.mockResolvedValueOnce({
        status: "ready", version: "1", server_time: 300,
        containers: [row, { ...row, name: "future", id: "b", started: 999 }, { ...row, id: "c", name: "stop", state: "exited" }],
    }).mockResolvedValueOnce({ status: "ready", version: "1", server_time: 310, unchanged: true })
    render(<DockerDialog id={7} onClose={vi.fn()} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(screen.getByText(/00:03:10/)).toBeTruthy()
    expect(document.querySelectorAll("time")).toHaveLength(1)
    expect(document.querySelector("time")?.dateTime).toBe(new Date(110000).toISOString())
    await act(async () => { await vi.advanceTimersByTimeAsync(10000) })
    expect(screen.getByText(/00:03:20/)).toBeTruthy()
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
    expect(fetcher).toHaveBeenLastCalledWith("GET", "/api/v1/server/3/containers?keys=1", undefined, expect.any(AbortSignal))
    expect(screen.queryByText("secret")).toBeNull()
    expect(screen.getByText("Docker.failed")).toBeTruthy()
})

test.each([false, true])("hung refresh clears details and ignores late replies (fallback=%s)", async fallback => {
    vi.useFakeTimers()
    const secret = { status: "ready", version: "1", containers: [{ name: "private", id: "a", image: "repo", state: "running" }] }
    let deliver!: (value: unknown) => void
    fetcher.mockResolvedValueOnce(secret)
    if (fallback) fetcher.mockResolvedValueOnce({ status: "ready", base: "lost", version: "2" })
    fetcher.mockImplementationOnce(() => new Promise(resolve => { deliver = resolve }))
        .mockResolvedValueOnce({ status: "ready", version: "3", containers: [] })
    const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
    render(<DockerDialog id={7} onClose={vi.fn()} />)
    await tick(0)
    expect(screen.getByText("private")).toBeTruthy()
    await tick(20000)
    expect(screen.queryByText("private")).toBeNull()
    expect(screen.getByText("Docker.failed")).toBeTruthy()
    expect(fetcher.mock.lastCall?.[3].aborted).toBe(true)
    await act(async () => { deliver(secret) })
    expect(screen.queryByText("private")).toBeNull()
    await tick(10000)
    expect(screen.getByText("Docker.empty")).toBeTruthy()
    expect(fetcher.mock.lastCall?.[1]).not.toContain("version=")
})

test("distinguishes a successful empty inventory", async () => {
    fetcher.mockResolvedValue({ status: "ready", containers: [] })
    render(<DockerDialog id={42} onClose={vi.fn()} />)
    expect(await screen.findByText("Docker.empty")).toBeTruthy()
})

test("hidden dialogs discard rows and ignore late responses", async () => {
    vi.useFakeTimers()
    const hidden = vi.spyOn(document, "hidden", "get")
    try {
        let resolve!: (reply: unknown) => void
        fetcher.mockReturnValueOnce(new Promise(done => { resolve = done }))
            .mockResolvedValueOnce({ status: "ready", containers: [] })
        render(<DockerDialog id={7} onClose={vi.fn()} />)
        const toggle = (value: boolean) => act(async () => {
            hidden.mockReturnValue(value)
            document.dispatchEvent(new Event("visibilitychange"))
            await vi.advanceTimersByTimeAsync(0)
        })
        await toggle(true)
        await act(async () => {
            resolve({ status: "ready", containers: [{ name: "private", id: "a", image: "repo", state: "running" }] })
            await vi.advanceTimersByTimeAsync(30000)
        })
        expect(screen.queryByText("private")).toBeNull()
        expect(fetcher).toHaveBeenCalledTimes(1)
        await toggle(false)
        expect(screen.getByText("Docker.empty")).toBeTruthy()
    } finally {
        hidden.mockRestore()
    }
})

test("distinguishes shared networks, dual-stack publishing, expose and missing data", () => {
    const row = { name: "web", state: "running", id: "id", image: "app" }
    const view = render(<DockerNetwork row={{ ...row, network_mode: "container:worker", ports: [
        { IP: "192.0.2.1", PrivatePort: 80, PublicPort: 8080, Type: "tcp" },
        { IP: "2001:db8::1", PrivatePort: 80, PublicPort: 8080, Type: "tcp" },
        { PrivatePort: 53, Type: "udp" },
    ] }} />)
    expect(screen.getByText("container:worker")).toBeTruthy()
    expect(screen.getByText(/192\.0\.2\.1:8080/)).toBeTruthy()
    expect(screen.getByText(/\[2001:db8::1\]:8080/)).toBeTruthy()
    expect(screen.getByText("Docker.exposed")).toBeTruthy()
    expect(screen.getByText("53/udp")).toBeTruthy()
    view.rerender(<DockerNetwork row={{ ...row, ports: "limit" }} />)
    expect(screen.getByText("Docker.limit")).toBeTruthy()
    view.rerender(<DockerNetwork row={{ ...row, ports: [] }} />)
    expect(screen.getByText("Docker.noBindings")).toBeTruthy()
    view.rerender(<DockerNetwork row={row} />)
    expect(screen.getAllByText("Docker.unreported")).toHaveLength(2)
})

test("replaces admin details on a viewer role change", () => {
    const row = { name: "web", state: "running", id: "id", image: "app" }
    const prior = { status: "ready" as const, version: "v", updated_at: 1, containers: [{ ...row, network_mode: "private" }], changes: null }
    const next = mergePage(prior, { ...prior, version: "m-v", containers: [{ ...row, network: "custom", published: "2" }] })
    expect(JSON.stringify(next)).not.toContain("private")
    expect(() => mergePage(prior, { ...next, unchanged: true })).toThrow()
})
