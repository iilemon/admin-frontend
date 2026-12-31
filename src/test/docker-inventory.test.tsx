import { DockerNetwork } from "@/components/docker-network"
import { DockerUptime } from "@/components/docker-uptime"
import { mergePage } from "@/lib/docker-inventory"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, test, vi } from "vitest"

vi.mock("react-i18next", () => ({
    useTranslation: () => ({ t: (key: string) => key }),
    initReactI18next: { type: "3rdParty", init: () => undefined },
}))

const networkRow = { name: "web", state: "running", id: "id", image: "app" }
afterEach(cleanup)

test("uses fresh server time with unchanged rows and hides unavailable times", () => {
    const row = { ...networkRow, started: 110 }
    const prior = { status: "ready" as const, version: "v", updated_at: 1, containers: [row], changes: null }
    const next = mergePage(prior, { ...prior, unchanged: true, containers: null, server_time: 310 })
    const view = render(<DockerUptime row={next.containers![0]} now={next.server_time} />)
    expect(screen.getByText(/00:03:20/)).toBeTruthy()
    expect(document.querySelector("time")?.dateTime).toBe(new Date(110000).toISOString())
    for (const change of [{ state: "exited" }, { started: 999 }]) {
        view.rerender(<DockerUptime row={{ ...row, ...change }} now={310} />)
        expect(document.querySelector("time")).toBeNull()
    }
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

test("distinguishes shared networks, dual-stack publishing, expose and missing data", () => {
    const view = render(<DockerNetwork row={{ ...networkRow, network_mode: "container:worker", ports: [
        { IP: "192.0.2.1", PrivatePort: 80, PublicPort: 8080, Type: "tcp" },
        { IP: "2001:db8::1", PrivatePort: 80, PublicPort: 8080, Type: "tcp" },
        { PrivatePort: 53, Type: "udp" },
    ] }} />)
    expect(screen.getByText("container:worker")).toBeTruthy()
    expect(screen.getByText(/192\.0\.2\.1:8080/)).toBeTruthy()
    expect(screen.getByText(/\[2001:db8::1\]:8080/)).toBeTruthy()
    expect(screen.getByText("Docker.exposed")).toBeTruthy()
    expect(screen.getByText("53/udp")).toBeTruthy()
    view.rerender(<DockerNetwork row={{ ...networkRow, ports: "limit" }} />)
    expect(screen.getByText("Docker.limit")).toBeTruthy()
    view.rerender(<DockerNetwork row={{ ...networkRow, ports: [] }} />)
    expect(screen.getByText("Docker.noBindings")).toBeTruthy()
    view.rerender(<DockerNetwork row={networkRow} />)
    expect(screen.getAllByText("Docker.unreported")).toHaveLength(2)
})

test("replaces admin details on a viewer role change", () => {
    const prior = { status: "ready" as const, version: "v", updated_at: 1, containers: [{ ...networkRow, network_mode: "private" }], changes: null }
    const next = mergePage(prior, { ...prior, version: "m-v", containers: [{ ...networkRow, network_mode: "custom", ports: [] }] })
    expect(JSON.stringify(next)).not.toContain("private")
    expect(() => mergePage(prior, { ...next, unchanged: true })).toThrow()
})
