import { DockerItem } from "@/components/docker-entry"
import { render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { expect, test, vi } from "vitest"

const settings = vi.hoisted(() => ({ data: { config: {} as Record<string, string> }, error: false }))
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock("swr", () => ({ default: (_: string, fetcher: unknown) => {
    expect(fetcher).toBeNull()
    return settings
} }))
vi.mock("@/components/ui/dropdown-menu", () => ({ DropdownMenuItem: ({ children }: { children: React.ReactNode }) => children }))

test("only a capable dashboard links directly to the selected server", () => {
    const page = () => <MemoryRouter><DockerItem id={7} /></MemoryRouter>
    const view = render(page())
    expect(screen.queryByRole("link")).toBeNull()
    settings.data.config.docker_visibility = "hidden"
    view.rerender(page())
    expect(screen.getByRole("link").getAttribute("href")).toBe("/dashboard/containers?server=7")
    settings.error = true
    view.rerender(page())
    expect(screen.queryByRole("link")).toBeNull()
})
