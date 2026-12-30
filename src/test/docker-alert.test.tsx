import { DockerAlert } from "@/components/docker-alert"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, expect, test, vi } from "vitest"

const create = vi.hoisted(() => vi.fn())
vi.mock("@/api/alert-rule", () => ({ createAlertRule: create }))
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ profile: { role: 0 } }) }))
vi.mock("@/hooks/useServer", () => ({ useServer: () => ({ servers: [{ id: 7, name: "north" }, { id: 8, name: "south" }] }) }))
vi.mock("@/hooks/useNotfication", () => ({ useNotification: () => ({ notifierGroup: [{ group: { id: 1, name: "group" } }] }) }))
vi.mock("@/components/docker-entry", () => ({ useDockerEnabled: () => true }))
vi.mock("react-i18next", () => ({ initReactI18next: { type: "3rdParty", init: () => undefined }, useTranslation: () => ({ t: (k: string) => k }) }))
vi.mock("@/components/ui/select", () => ({
    Select: ({ value, onValueChange, children }: { value: string; onValueChange: (v: string) => void; children: ReactNode }) =>
        <select value={value} onChange={e => onValueChange(e.target.value)}>{children}</select>,
    SelectItem: "option", SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
    SelectTrigger: () => null, SelectValue: () => null,
}))
afterEach(() => { cleanup(); vi.unstubAllGlobals(); create.mockReset() })

test.each([false, true])("server-wide or exact name selection (%s)", async specific => {
    const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ success: true, data: {
        status: "ready", containers: [{ name: "api", image: "api:1", id: "temporary" }, { name: "db", image: "db:2" }],
    } }) }))
    vi.stubGlobal("fetch", fetch)
    render(<DockerAlert mutate={vi.fn()} />)
    fireEvent.click(screen.getByText("Docker.alert"))
    const select = (i: number, value: string) => fireEvent.change(screen.getAllByRole("combobox")[i], { target: { value } })
    select(0,"7")
    select(1,"1")
    fireEvent.change(document.querySelector("input[name=name]")!, { target: { value: "Test" } })
    expect(fetch).not.toHaveBeenCalled()
    if (specific) {
        select(3, "one")
        await screen.findByText("api · api:1")
        expect(fetch.mock.calls[0]).toContain("/api/v1/server/7/containers?keys=1")
        fireEvent.change(screen.getByLabelText("Docker.containerFilter"), { target: { value: "AP" } })
        expect(screen.queryByText("db · db:2")).toBeNull()
        fireEvent.click(screen.getByText("api · api:1"))
    }
    fireEvent.click(screen.getByText("Docker.save"))
    await waitFor(() => expect(create).toHaveBeenCalledOnce())
    expect(create.mock.calls[0][0].rules[0]).toEqual({ type: "docker", cover: 1, duration: 60, ignore: { "7": true },
        docker: specific ? { kind: "stopped", name: "api", image: "" } : { kind: "stopped" } })
})
