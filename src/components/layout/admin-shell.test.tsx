import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { AdminShell } from "./admin-shell";
import { RAIL_EXPANDED_STORAGE_KEY } from "./admin-nav";

let mockPathname = "/admin";
const mockPush = vi.fn();

vi.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({
    refresh: vi.fn(),
    push: mockPush,
  }),
}));

vi.mock("@/features/auth/actions", () => ({
  logoutAdmin: vi.fn(),
}));

vi.mock("@/components/theme-toggle", () => ({
  ThemeToggle: ({ className }: { className?: string }) => (
    <button type="button" className={className}>
      Theme
    </button>
  ),
}));

vi.mock("@/components/font-scale-toggle", () => ({
  FontScaleToggle: ({ className }: { className?: string }) => (
    <button type="button" className={className}>
      FontScale
    </button>
  ),
}));

describe("AdminShell", () => {
  beforeEach(() => {
    mockPathname = "/admin";
    window.localStorage.clear();
    mockPush.mockClear();
  });

  // Closing the sheet pops its history entry, which cancels a navigation still in flight.
  it("keeps the Más sheet open until the tapped destination has loaded", () => {
    vi.useFakeTimers();
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    const shell = () => (
      <AdminShell displayName="Admin User" role="SUPER_ADMIN">
        <div>Content</div>
      </AdminShell>
    );
    const { rerender } = render(shell());
    act(() => {
      vi.runAllTimers();
    });

    fireEvent.click(screen.getByRole("button", { name: "Más" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("link", { name: /Clientes/ }));
    act(() => {
      vi.runAllTimers();
    });

    expect(mockPush).toHaveBeenCalledWith("/admin/customers");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(back).not.toHaveBeenCalled();

    mockPathname = "/admin/customers";
    rerender(shell());
    act(() => {
      vi.runAllTimers();
    });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    back.mockRestore();
    vi.useRealTimers();
  });

  // Lets the mount reset run, then opens "Más" and lets Radix start listening for outside taps.
  function openMoreSheet() {
    vi.useFakeTimers();
    render(
      <AdminShell displayName="Admin User" role="SUPER_ADMIN">
        <div>Content</div>
      </AdminShell>,
    );
    act(() => {
      vi.runAllTimers();
    });
    fireEvent.click(screen.getByRole("button", { name: "Más" }));
    act(() => {
      vi.runAllTimers();
    });
  }

  function tapOutside(element: HTMLElement) {
    fireEvent.pointerDown(element);
    fireEvent.pointerUp(element);
    fireEvent.click(element);
    act(() => {
      vi.runAllTimers();
    });
  }

  // jsdom has no layout: this checks the wiring; that it covers the page is checked in a browser.
  it("puts a backdrop behind the Más sheet and closes the sheet when it is tapped", () => {
    openMoreSheet();

    tapOutside(document.querySelector<HTMLElement>("[data-more-backdrop]")!);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.querySelector("[data-more-backdrop]")).toBeNull();
    vi.useRealTimers();
  });

  it("closes the Más sheet when the current bar tab is tapped", () => {
    openMoreSheet();

    const mobileNav = screen.getByRole("navigation", { name: "Navegación móvil" });
    fireEvent.click(within(mobileNav).getByRole("link", { name: "Inicio" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mockPush).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it.each(["Cerrar", "Cerrar menú"])("clears the loading indicator when %s dismisses the sheet mid-load", (name) => {
    openMoreSheet();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("link", { name: /Clientes/ }));
    expect(screen.getByText("Cargando…")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name }));

    expect(screen.queryByText("Cargando…")).not.toBeInTheDocument();
    vi.useRealTimers();
  });

  it("only closes the sheet when the current page is tapped", () => {
    mockPathname = "/admin/customers";
    openMoreSheet();

    fireEvent.click(within(screen.getByRole("dialog")).getByRole("link", { name: /Clientes/ }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mockPush).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("returns to the section list from one of its detail pages", () => {
    mockPathname = "/admin/customers/abc";
    render(
      <AdminShell displayName="Admin User" role="SUPER_ADMIN">
        <div>Content</div>
      </AdminShell>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Más" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("link", { name: /Clientes/ }));

    expect(mockPush).toHaveBeenCalledWith("/admin/customers");
  });

  it("closes the profile menu when clicking outside it", () => {
    render(
      <AdminShell displayName="Admin User" role="admin">
        <div>Content</div>
      </AdminShell>,
    );

    const profileMenu = screen.getByText("Salir").closest("details");
    expect(profileMenu).not.toBeNull();
    fireEvent.click(profileMenu!.querySelector("summary")!);
    expect(profileMenu).toHaveProperty("open", true);

    fireEvent.click(screen.getByText("Content"));

    expect(profileMenu).toHaveProperty("open", false);
  });

  it("keeps the profile menu open for inside clicks and preserves trigger toggling", () => {
    render(
      <AdminShell displayName="Admin User" role="admin">
        <div>Content</div>
      </AdminShell>,
    );

    const profileMenu = screen.getByText("Salir").closest("details");
    const trigger = profileMenu!.querySelector("summary")!;

    fireEvent.click(trigger);
    expect(profileMenu).toHaveProperty("open", true);

    fireEvent.click(screen.getByRole("button", { name: "Theme" }));
    expect(profileMenu).toHaveProperty("open", true);

    fireEvent.click(trigger);
    expect(profileMenu).toHaveProperty("open", false);
  });

  it("marks the Inicio mobile tab as current on the dashboard route", () => {
    mockPathname = "/admin";
    render(
      <AdminShell displayName="Admin User" role="admin">
        <div>Content</div>
      </AdminShell>,
    );

    const mobileNav = screen.getByRole("navigation", { name: "Navegación móvil" });
    const current = mobileNav.querySelectorAll('[aria-current="page"]');
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveAttribute("href", "/admin");
  });

  it.each([
    ["/admin/customers", "/admin/customers", "Clientes"],
    ["/admin/workers", "/admin/workers", "Trabajadores"],
    ["/admin/quotes", "/admin/quotes", "Cotizaciones"],
    ["/admin/work-orders", "/admin/work-orders", "Trabajos"],
    ["/admin/notas", "/admin/notas", "Notas"],
    ["/admin/nomina", "/admin/nomina", "Nómina"],
    ["/admin/historical", "/admin/historical", "Carga de histórico"],
    ["/asistente", "/asistente", "Asistente"],
  ])("marks only the matching desktop item as current for %s", (pathname, href, label) => {
    mockPathname = pathname;
    render(
      <AdminShell displayName="Admin User" role="admin">
        <div>Content</div>
      </AdminShell>,
    );

    const desktopNav = screen.getByRole("navigation", { name: "Navegación principal" });
    const current = desktopNav.querySelectorAll('[aria-current="page"]');

    expect(current).toHaveLength(1);
    expect(current[0]).toHaveAttribute("href", href);
    expect(current[0]).toHaveTextContent(label);
  });

  it.each([
    ["/admin", "/admin"],
    ["/admin/quotes", "/admin/quotes"],
    ["/admin/work-orders", "/admin/work-orders"],
    ["/admin/notas", "/admin/notas"],
  ])("marks only the matching primary mobile item as current for %s", (pathname, href) => {
    mockPathname = pathname;
    render(
      <AdminShell displayName="Admin User" role="admin">
        <div>Content</div>
      </AdminShell>,
    );

    const mobileNav = screen.getByRole("navigation", { name: "Navegación móvil" });
    const current = mobileNav.querySelectorAll('[aria-current="page"]');

    expect(current).toHaveLength(1);
    expect(current[0]).toHaveAttribute("href", href);
  });

  it.each([
    "/admin/customers",
    "/admin/nomina",
    "/admin/historical",
    "/asistente",
    "/admin/nomina/worker-1",
  ])("marks the Más button as current for secondary route %s", (pathname) => {
    mockPathname = pathname;
    render(
      <AdminShell displayName="Admin User" role="admin">
        <div>Content</div>
      </AdminShell>,
    );

    const mobileNav = screen.getByRole("navigation", { name: "Navegación móvil" });
    const current = mobileNav.querySelectorAll('[aria-current="page"]');

    expect(current).toHaveLength(1);
    expect(current[0]).toHaveAttribute("aria-label", "Más");
  });

  it("shows the same four primary tabs and Más in the mobile bar for every role", () => {
    const { unmount } = render(
      <AdminShell displayName="Patron User" role="ADMIN">
        <div>Content</div>
      </AdminShell>,
    );
    const adminLinks = within(screen.getByRole("navigation", { name: "Navegación móvil" }))
      .getAllByRole("link")
      .map((link) => link.getAttribute("aria-label"));
    unmount();

    render(
      <AdminShell displayName="Super Admin" role="SUPER_ADMIN">
        <div>Content</div>
      </AdminShell>,
    );
    const mobileNav = screen.getByRole("navigation", { name: "Navegación móvil" });
    const superLinks = within(mobileNav)
      .getAllByRole("link")
      .map((link) => link.getAttribute("aria-label"));

    expect(adminLinks).toEqual(["Inicio", "Cotizaciones", "Trabajos", "Notas"]);
    expect(superLinks).toEqual(adminLinks);
    expect(within(mobileNav).getByRole("button", { name: "Más" })).toBeInTheDocument();
    expect(mobileNav.querySelector(".grid-cols-5")).toBeInTheDocument();
  });

  it("gives every icon-only mobile destination a full accessible name and tooltip", () => {
    render(
      <AdminShell displayName="Admin User" role="admin">
        <div>Content</div>
      </AdminShell>,
    );

    const mobileNav = screen.getByRole("navigation", { name: "Navegación móvil" });
    const links = within(mobileNav).getAllByRole("link");

    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/admin",
      "/admin/quotes",
      "/admin/work-orders",
      "/admin/notas",
    ]);
    expect(links.map((link) => link.getAttribute("aria-label"))).toEqual([
      "Inicio",
      "Cotizaciones",
      "Trabajos",
      "Notas",
    ]);
    expect(links.map((link) => link.getAttribute("title"))).toEqual([
      "Inicio",
      "Cotizaciones",
      "Trabajos",
      "Notas",
    ]);
    expect(links.every((link) => link.className.includes("focus-visible:ring-2"))).toBe(true);
    expect(links.every((link) => link.className.includes("min-h-[var(--tap-min-height)]"))).toBe(true);
    expect(within(mobileNav).queryByText(/Cotiz\.|Hist\.|^IA$/)).not.toBeInTheDocument();
    expect(mobileNav).toHaveStyle({ paddingBottom: "env(safe-area-inset-bottom)" });
  });

  it("opens the grouped Más sheet and turns Más into Cerrar while it is open", () => {
    render(
      <AdminShell displayName="Admin User" role="admin">
        <div>Content</div>
      </AdminShell>,
    );

    const mobileNav = screen.getByRole("navigation", { name: "Navegación móvil" });
    fireEvent.click(within(mobileNav).getByRole("button", { name: "Más" }));

    const dialog = screen.getByRole("dialog", { name: "Más" });
    expect(within(mobileNav).getByRole("button", { name: "Cerrar" })).toHaveAttribute("aria-expanded", "true");
    expect(within(mobileNav).queryByRole("button", { name: "Más" })).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cerrar menú" }));
    expect(screen.queryByRole("dialog", { name: "Más" })).not.toBeInTheDocument();
    expect(within(mobileNav).getByRole("button", { name: "Más" })).toHaveAttribute("aria-expanded", "false");
  });

  it("lists only ADMIN destinations in the Más sheet for ADMIN", () => {
    render(
      <AdminShell displayName="Patron User" role="ADMIN">
        <div>Content</div>
      </AdminShell>,
    );

    fireEvent.click(within(screen.getByRole("navigation", { name: "Navegación móvil" })).getByRole("button", { name: "Más" }));
    const dialog = screen.getByRole("dialog", { name: "Más" });

    expect(within(dialog).getByRole("group", { name: "Operación" })).toBeInTheDocument();
    expect(within(dialog).queryByRole("group", { name: "Herramientas" })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("group", { name: "Administración" })).not.toBeInTheDocument();

    const operacion = within(dialog).getByRole("group", { name: "Operación" });
    expect(within(operacion).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
      "/admin/customers",
      "/admin/nomina",
      "/admin/balance",
    ]);
  });

  it("groups the Más sheet into Operación, Herramientas and Administración for SUPER_ADMIN", () => {
    render(
      <AdminShell displayName="Super Admin" role="SUPER_ADMIN">
        <div>Content</div>
      </AdminShell>,
    );

    fireEvent.click(within(screen.getByRole("navigation", { name: "Navegación móvil" })).getByRole("button", { name: "Más" }));
    const dialog = screen.getByRole("dialog", { name: "Más" });

    const groups = within(dialog).getAllByRole("group").map((group) => group.getAttribute("aria-labelledby"));
    expect(groups).toHaveLength(3);
    expect(within(dialog).getByRole("group", { name: "Operación" })).toBeInTheDocument();
    expect(within(dialog).getByRole("group", { name: "Herramientas" })).toBeInTheDocument();
    expect(within(dialog).getByRole("group", { name: "Administración" })).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: /Carga de histórico/ })).toHaveAttribute("href", "/admin/historical");
    expect(within(dialog).getByRole("link", { name: /Usuarios/ })).toHaveAttribute("href", "/admin/users");
  });

  it("marks only one item current inside the Más sheet when it is open on a secondary route", () => {
    mockPathname = "/admin/customers";
    render(
      <AdminShell displayName="Patron User" role="ADMIN">
        <div>Content</div>
      </AdminShell>,
    );

    fireEvent.click(within(screen.getByRole("navigation", { name: "Navegación móvil" })).getByRole("button", { name: "Más" }));
    const dialog = screen.getByRole("dialog", { name: "Más" });
    const current = dialog.querySelectorAll('[aria-current="page"]');
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveAttribute("href", "/admin/customers");
  });

  it("styles the Más sheet with tonal active rows, borderless gray icons and 11px group titles", () => {
    mockPathname = "/admin/customers";
    render(
      <AdminShell displayName="Patron User" role="ADMIN">
        <div>Content</div>
      </AdminShell>,
    );

    const mobileNav = screen.getByRole("navigation", { name: "Navegación móvil" });
    fireEvent.click(within(mobileNav).getByRole("button", { name: "Más" }));
    const dialog = screen.getByRole("dialog", { name: "Más" });

    const active = dialog.querySelector('[aria-current="page"]') as HTMLElement;
    expect(active).toHaveClass("bg-[var(--color-tonal-bg)]", "text-[var(--color-tonal-fg)]", "rounded-[var(--radius-sm)]");
    expect(active.className).not.toContain("bg-[image:var(--gradient-primary)]");
    expect(active.querySelector("span")).not.toHaveClass("bg-[var(--color-blue-tint)]");
    expect(dialog.querySelector(".bg-\\[var\\(--color-surface\\)\\]")).toBeNull();

    const title = within(dialog).getByRole("heading", { name: "Operación" });
    expect(title).toHaveClass("text-[11px]", "uppercase", "text-[var(--color-text-muted)]");
    expect(dialog.querySelectorAll(".bg-\\[image\\:var\\(--gradient-primary\\)\\]")).toHaveLength(0);
  });

  it("shows a text label under every mobile bar icon and on the collapsed rail", () => {
    render(
      <AdminShell displayName="Admin User" role="SUPER_ADMIN">
        <div>Content</div>
      </AdminShell>,
    );

    const mobileNav = screen.getByRole("navigation", { name: "Navegación móvil" });
    for (const label of ["Inicio", "Cotizaciones", "Trabajos", "Notas", "Más"]) {
      expect(within(mobileNav).getByText(label)).toBeVisible();
    }
    const rail = screen.getByRole("navigation", { name: "Navegación principal" });
    expect(within(rail).getByText("Cotizaciones")).not.toHaveClass("opacity-0");
  });

  it("collapses the desktop rail to 80px by default with the short logo", () => {
    render(
      <AdminShell displayName="Admin User" role="SUPER_ADMIN">
        <div>Content</div>
      </AdminShell>,
    );

    const aside = screen.getByRole("complementary");
    expect(aside).toHaveClass("w-20");
    expect(aside).not.toHaveClass("w-64");

    const rail = aside.querySelector("[data-admin-rail]");
    expect(rail).toHaveAttribute("data-expanded", "false");

    const brandButton = screen.getByRole("button", { name: "Expandir menú" });
    expect(brandButton).toHaveAttribute("aria-expanded", "false");
    expect(brandButton.querySelector("img")).toHaveAttribute("src", "/logo-white-short.png");
    expect(brandButton.querySelector("img")?.className).toContain("brightness(0)");
  });

  it("expands the rail as an overlay without changing the rail width, and remembers it", () => {
    const { unmount } = render(
      <AdminShell displayName="Admin User" role="SUPER_ADMIN">
        <div>Content</div>
      </AdminShell>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Expandir menú" }));

    const aside = screen.getByRole("complementary");
    expect(aside).toHaveClass("w-20");
    expect(aside.querySelector("[data-admin-rail]")).toHaveAttribute("data-expanded", "true");
    expect(aside.querySelector("[data-admin-rail]")).toHaveClass("w-[220px]");
    expect(screen.getByRole("button", { name: "Contraer menú" })).toHaveAttribute("aria-expanded", "true");
    expect(window.localStorage.getItem(RAIL_EXPANDED_STORAGE_KEY)).not.toBeNull();
    unmount();

    render(
      <AdminShell displayName="Admin User" role="SUPER_ADMIN">
        <div>Content</div>
      </AdminShell>,
    );
    expect(screen.getByRole("complementary").querySelector("[data-admin-rail]")).toHaveAttribute(
      "data-expanded",
      "true",
    );

    fireEvent.click(screen.getByRole("button", { name: "Contraer menú" }));
    expect(screen.getByRole("complementary").querySelector("[data-admin-rail]")).toHaveAttribute(
      "data-expanded",
      "false",
    );
  });

  it("gives the desktop sidebar a single flat tonal active item, with no gradient", () => {
    mockPathname = "/admin/quotes/new";
    render(
      <AdminShell displayName="Admin User" role="ADMIN">
        <div>Content</div>
      </AdminShell>,
    );

    const desktopNav = screen.getByRole("navigation", { name: "Navegación principal" });
    const current = desktopNav.querySelectorAll('[aria-current="page"]');
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveAttribute("href", "/admin/quotes");
    expect(current[0]).toHaveClass("bg-[var(--color-tonal-bg)]", "text-[var(--color-tonal-fg)]");
    expect(current[0].className).not.toContain("gradient");
  });

  it("marks the active mobile bar item with a flat tonal pill and tonal label, with no gradient", () => {
    mockPathname = "/admin/work-orders";
    render(
      <AdminShell displayName="Admin User" role="SUPER_ADMIN">
        <div>Content</div>
      </AdminShell>,
    );

    const mobileNav = screen.getByRole("navigation", { name: "Navegación móvil" });
    const current = within(mobileNav).getByRole("link", { name: "Trabajos" });
    expect(current).toHaveAttribute("aria-current", "page");
    const [pill, label] = Array.from(current.children) as HTMLElement[];
    expect(pill).toHaveClass("bg-[var(--color-tonal-bg)]", "text-[var(--color-tonal-fg)]");
    expect(label).toHaveClass("text-[var(--color-tonal-fg)]", "font-semibold");
    expect(mobileNav.innerHTML).not.toContain("gradient");
  });

  it("does not render static Operaciones subtitle under sidebar brand mark", () => {
    render(
      <AdminShell displayName="Admin User" role="admin">
        <div>Content</div>
      </AdminShell>,
    );

    const aside = screen.getByRole("complementary");
    expect(within(aside).queryByText(/operaciones/i)).not.toBeInTheDocument();
  });

  it("does not render redundant section title or h1 in desktop top bar", () => {
    mockPathname = "/admin/quotes";
    render(
      <AdminShell displayName="Admin User" role="admin">
        <div>Content</div>
      </AdminShell>,
    );

    const header = screen.getByRole("banner");
    expect(within(header).queryByRole("heading")).not.toBeInTheDocument();
  });

  it("links the mobile SEBASAM brand mark to the dashboard", () => {
    render(
      <AdminShell displayName="Admin User" role="admin">
        <div>Content</div>
      </AdminShell>,
    );

    const brandLinks = screen.getAllByRole("link", { name: "SEBASAM" });
    expect(brandLinks).toHaveLength(1);
    expect(brandLinks[0]).toHaveAttribute("href", "/admin");
    expect(brandLinks[0].className).toContain("min-h-[var(--tap-min-height)]");
    expect(brandLinks[0].className).toContain("focus-visible:ring-[3px]");
  });

  it("hides shell navigation and header when printing", () => {
    render(
      <AdminShell displayName="Admin User" role="admin">
        <div>Content</div>
      </AdminShell>,
    );

    expect(screen.getByRole("complementary")).toHaveClass("print:hidden");
    expect(screen.getByRole("banner")).toHaveClass("print:hidden");
    expect(screen.getByRole("navigation", { name: "Navegación móvil" })).toHaveClass("print:hidden");
  });

  it("limits ADMIN desktop navigation to patron destinations", () => {
    render(
      <AdminShell displayName="Patron User" role="ADMIN">
        <div>Content</div>
      </AdminShell>,
    );

    const desktopNav = screen.getByRole("navigation", { name: "Navegación principal" });
    expect(within(desktopNav).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
      "/admin",
      "/admin/quotes",
      "/admin/work-orders",
      "/admin/notas",
      "/admin/customers",
      "/admin/nomina",
      "/admin/balance",
    ]);
  });

  it("keeps the complete navigation for SUPER_ADMIN", () => {
    render(
      <AdminShell displayName="Super Admin" role="SUPER_ADMIN">
        <div>Content</div>
      </AdminShell>,
    );

    const desktopNav = screen.getByRole("navigation", { name: "Navegación principal" });
    expect(within(desktopNav).getByRole("link", { name: "Nómina" })).toBeInTheDocument();
    expect(within(desktopNav).getByRole("link", { name: "Usuarios" })).toBeInTheDocument();
  });
});
