import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, test, vi } from "vitest"
import { Controls } from "@/components/docker-control"
import Containers from "@/routes/containers"
import type { NodeView } from "@/hooks/useDockerFleet"

const fetcher = vi.hoisted(() => vi.fn())
const fleet = vi.hoisted(() => ({ nodes: [] as NodeView[], refresh: vi.fn() }))
vi.mock("@/hooks/useDockerFleet", async importOriginal => ({
    ...await importOriginal<typeof import("@/hooks/useDockerFleet")>(),
    useDockerFleet: () => fleet,
}))
vi.mock("@/api/api", () => ({ fetcher, FetcherMethod: { POST: "POST" } }))
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ profile: { id: 1, role: 0 } }) }))
vi.mock("react-i18next", () => ({
    useTranslation: () => ({ t: (key: string) => key }),
    initReactI18next: { type: "3rdParty", init: () => undefined },
}))
const host: NodeView = { id: 1, name: "node", manage: true, updated_at: 1, status: "ready", changes: [], containers: [] }
const row = { name: "web", id: "123", image: "image", state: "running" }
const preview = { code: "preview", token: "one-use" }
const button = (key: string) => screen.getByRole("button", { name: "Docker.op." + key })
afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.restoreAllMocks()
    fetcher.mockReset()
})

test("management requires a positive capability and edits degrade independently of lifecycle controls", () => {
    const view = render(<Controls host={{ ...host, manage: undefined }} row={row}>info</Controls>)
    expect(screen.queryByRole("button")).toBeNull()
    const ports = [{ IP: "127.0.0.1", PublicPort: 8123, PrivatePort: 80, Type: "tcp" }]
    const sample = { ...row, compose: true, ports, network_mode: "bridge" }
    const show = (change: Partial<typeof sample> & {health?: string}) =>
        view.rerender(<Controls host={host} row={{...sample, ...change}}>info</Controls>)
    const edit = (key: string) => screen.getByRole("button", {name: new RegExp(key)})
    for (const network_mode of ["host", "container:other"]) {
        show({ network_mode })
        expect(screen.queryByRole("button")).toBeNull()
    }
    show({ health: "starting" })
    expect(button("restart").hasAttribute("disabled")).toBe(false)
    expect(edit("Docker.op.cpu").hasAttribute("disabled")).toBe(true)
    show({ network_mode: "project_network" })
    expect(edit("Docker.bindings").hasAttribute("disabled")).toBe(true)
    expect(edit("Docker.op.policy").hasAttribute("disabled")).toBe(false)
    show({ health: "healthy" })
    expect(edit("Docker.bindings").hasAttribute("disabled")).toBe(false)
    show({ ports: [...ports, ...ports] })
    expect(edit("Docker.bindings").hasAttribute("disabled")).toBe(true)
    expect(fetcher).not.toHaveBeenCalled()
})

test.each([
    [undefined, "refused"], ["compose_multiple", "compose_multiple"], ["compose_path", "compose_path"],
    ["compose_path: /private/file.yml", "refused"],
])("refused edit (%s) explains the result without enabling confirmation", async (reason, expected) => {
    fetcher.mockResolvedValueOnce({ code: "refused", reason, token: preview.token })
    render(<Controls host={host} row={{...row, compose:true}}>info</Controls>)
    fireEvent.click(screen.getByRole("button", {name: /Docker.op.policy/}))
    fireEvent.change(screen.getByRole("combobox"), {target: {value: "always"}})
    await act(async () => { fireEvent.click(button("plan")) })
    expect(screen.getByRole("status").textContent).toBe("Docker.op." + expected)
    expect(screen.queryByText("Docker.op.apply")).toBeNull()
    fireEvent.click(button("back"))
    expect(button("stop").hasAttribute("disabled")).toBe(false)
    expect(fetcher).toHaveBeenCalledTimes(1)
})

test("deletion requires the stopped target name and the issued preview", async () => {
    fetcher.mockResolvedValueOnce(preview).mockResolvedValueOnce({code:"done"})
    render(<Controls host={host} row={{ ...row, state: "exited" }}>info</Controls>)
    await act(async () => { fireEvent.click(button("delete")) })
    expect(button("apply").hasAttribute("disabled")).toBe(true)
    fireEvent.change(screen.getByRole("textbox"), {target:{value:"web"}})
    await act(async () => { fireEvent.click(button("apply")) })
    expect(fetcher).toHaveBeenLastCalledWith("POST", "/api/v1/server/1/containers/control",
        expect.objectContaining({id:"123", action:"delete", confirm:"web", token:preview.token}), expect.any(AbortSignal))
    expect(screen.getByRole("status").textContent).toContain("done")
})
test("previews expire and no delayed reply survives a hidden tab or lost permission", async () => {
    vi.useFakeTimers()
    fetcher.mockResolvedValueOnce(preview)
    const view = render(<Controls host={host} row={row}>info</Controls>)
    expect(button("delete").hasAttribute("disabled")).toBe(true)
    await act(async () => { fireEvent.click(button("stop")) })
    await act(async () => { await vi.advanceTimersByTimeAsync(25000) })
    expect(screen.getByRole("status").textContent).toContain("expired")
    fireEvent.click(button("back"))
    let deliver!: (r: typeof preview) => void
    fetcher.mockImplementationOnce(() => new Promise(resolve => { deliver = resolve }))
    fireEvent.click(button("restart"))
    fireEvent(document, new Event("visibilitychange"))
    await act(async () => { deliver(preview) })
    expect(screen.queryByText("Docker.op.apply")).toBeNull()
    view.rerender(<Controls host={{...host,manage:false}} row={row}>info</Controls>)
    expect(screen.queryByRole("button")).toBeNull()
})

test.each([
    ["done", "version", "done"], ["reverted", "close", "reverted"],
    ["uncertain", "removed", "uncertain"], ["future-code", "removed", "uncertain"],
    ["done", "revoked", ""], ["done", "hidden", "done"],
])("confirmed %s across %s", async (code, event, expected) => {
    let deliver!: (value: unknown) => void
    fetcher.mockResolvedValueOnce(preview).mockImplementationOnce(() => new Promise(resolve => { deliver = resolve }))
    const current = { ...host, version: "v1", containers: [row] }
    fleet.nodes = [current]
    const view = render(<Containers />)
    fireEvent.click(screen.getByText("web"))
    await act(async () => { fireEvent.click(button("restart")) })
    fireEvent.click(button("apply"))
    if (event === "close") fireEvent.click(screen.getByText("Close"))
    if (event === "hidden") fleet.nodes = []
    else fleet.nodes = [{ ...current, version: "v2", manage: event !== "revoked", containers: event === "removed" ? [] : [row] }]
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(event === "hidden")
    if (event === "hidden") fireEvent(document, new Event("visibilitychange"))
    view.rerender(<Containers />)
    await act(async () => { deliver({ code }) })
    if (event === "hidden" || event === "revoked") {
        expect(screen.queryByText(/Docker\.op\.done/)).toBeNull()
        hidden.mockReturnValue(false)
        fleet.nodes = [current]
        fireEvent(document, new Event("visibilitychange"))
        view.rerender(<Containers />)
    }
    if (expected) expect(screen.getAllByText(new RegExp("Docker.op." + expected)).length).toBeGreaterThan(0)
    else expect(screen.queryByText(/Docker\.op\.done/)).toBeNull()
    expect(fetcher).toHaveBeenCalledTimes(2)
})
