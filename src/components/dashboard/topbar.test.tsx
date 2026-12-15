import { beginAccountOperation } from "@/features/security/account-operations";
import type { ReactNode } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UNSAVED_CHANGES_MESSAGE, useUnsavedChanges } from "@/features/navigation/unsaved-changes";
import type { SecuritySession } from "@/features/security/security-session";
import { Topbar } from "./topbar";

function UnsavedEditor() {
  useUnsavedChanges(true);
  return null;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: { children: ReactNode; href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const session: SecuritySession = {
  authenticated: true,
  identity: { id: "user-1", provider: "local", subject: "operator-1", email: null, displayName: "Оператор" },
  memberships: ["org-1", "org-2"].map((id, index) => ({
    organizationId: id,
    organizationSlug: id,
    organizationName: `Організація ${index + 1}`,
    roles: ["viewer"],
    permissions: ["dashboard.read"],
  })),
};

describe("Topbar operator actions", () => {
  it("#2505 offers «Мої пристрої» next to sign-out only for the local identity provider", () => {
    const account = {
      title: "Огляд",
      onMenuOpen: vi.fn(),
      onSignOut: vi.fn(),
      securitySession: session,
      selectedMembership: session.memberships[0],
    };
    const view = render(<Topbar {...account} />);
    expect(screen.queryByRole("button", { name: "Мої пристрої" })).toBeNull();
    view.unmount();

    vi.stubEnv("NEXT_PUBLIC_NEXOLAB_AUTH_PROVIDER", "local");
    render(<Topbar {...account} />);
    const devices = screen.getByRole("button", { name: "Мої пристрої" });
    expect(devices).toHaveAttribute("aria-haspopup", "dialog");
    expect(devices).toHaveClass("icon-button", "max-lg:min-h-11", "max-lg:min-w-11");
    // It sits immediately before sign-out, inside the account block.
    expect(devices.nextElementSibling).toBe(screen.getByRole("button", { name: "Вийти з NEXOLAB" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers real destinations and does not invent account or notification data", () => {
    render(<Topbar title="Огляд" onMenuOpen={vi.fn()} showAlerts />);
    expect(screen.getByText("Огляд")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Відкрити тривоги" })).toHaveAttribute("href", "/alerts");
    expect(screen.getByRole("link", { name: "Нова сесія" })).toHaveAttribute("href", "/sessions/new");
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    for (const text of ["24 липня 2026", "12", "Administrator", "Інженер", "Лабораторія 1", "⌘ K"]) {
      expect(screen.queryByText(text)).not.toBeInTheDocument();
    }
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("keeps primary mobile touch areas at least 44px without globally resizing icons", () => {
    render(
      <Topbar title="Огляд" onMenuOpen={vi.fn()} onSignOut={vi.fn()} showCreateSession={false} showAlerts />,
    );

    const primaryActions = [
      screen.getByRole("button", { name: "Відкрити меню" }),
      screen.getByRole("link", { name: "Відкрити тривоги" }),
      screen.getByRole("button", { name: "Вийти з NEXOLAB" }),
    ];
    for (const control of primaryActions) {
      expect(control).toHaveClass("icon-button");
      expect(control).toHaveClass("max-lg:min-h-11", "max-lg:min-w-11");
      expect(control).not.toHaveClass("h-11", "w-11");
    }
  });

  it("uses verified membership and invokes organization and account actions", () => {
    const select = vi.fn();
    const signOut = vi.fn();
    const menu = vi.fn();
    render(
      <Topbar
        title="Огляд"
        onMenuOpen={menu}
        securitySession={session}
        selectedMembership={session.memberships[0]}
        onOrganizationChange={select}
        onSignOut={signOut}
      />,
    );
    expect(screen.getByText("Оператор")).toBeInTheDocument();
    expect(screen.getByText("Спостерігач")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Відкрити тривоги" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: "Організація" }), { target: { value: "org-2" } });
    expect(select).toHaveBeenCalledExactlyOnceWith("org-2");
    fireEvent.click(screen.getByRole("button", { name: "Вийти з NEXOLAB" }));
    expect(signOut).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Відкрити меню" }));
    expect(menu).toHaveBeenCalledTimes(1);
  });

  it("#2148 asks before any top bar exit drops unsaved editor work, and stays when refused", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const select = vi.fn();
    const signOut = vi.fn();
    const createSession = vi.fn();
    const view = render(
      <>
        <UnsavedEditor />
        <Topbar
          title="Вітрина 1"
          onMenuOpen={vi.fn()}
          showAlerts
          securitySession={session}
          selectedMembership={session.memberships[0]}
          onOrganizationChange={select}
          onSignOut={signOut}
        />
      </>,
    );

    // fireEvent.click returns false when the handler cancelled the navigation
    expect(fireEvent.click(screen.getByRole("link", { name: "Відкрити тривоги" }))).toBe(false);
    expect(fireEvent.click(screen.getByRole("link", { name: "Нова сесія" }))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Вийти з NEXOLAB" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Організація" }), { target: { value: "org-2" } });
    expect(confirm).toHaveBeenCalledTimes(4);
    expect(confirm).toHaveBeenLastCalledWith(UNSAVED_CHANGES_MESSAGE);
    expect(signOut).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
    expect(screen.getByRole("combobox", { name: "Організація" })).toHaveValue("org-1");

    view.rerender(
      <>
        <UnsavedEditor />
        <Topbar title="Вітрина 1" onMenuOpen={vi.fn()} onCreateSession={createSession} />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Нова сесія" }));
    expect(createSession).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Нова сесія" }));
    expect(createSession).toHaveBeenCalledTimes(1);
  });

  it("#2148 does not ask when nothing is unsaved", () => {
    const confirm = vi.spyOn(window, "confirm");
    const signOut = vi.fn();
    let linkCancelled: boolean | null = null;
    render(
      // the wrapper records the link's own decision, then stops jsdom from attempting a real navigation
      <div
        onClick={(event) => {
          linkCancelled = event.isDefaultPrevented();
          event.preventDefault();
        }}
      >
        <Topbar title="Огляд" onMenuOpen={vi.fn()} showAlerts onSignOut={signOut} />
      </div>,
    );
    fireEvent.click(screen.getByRole("link", { name: "Відкрити тривоги" }));
    expect(linkCancelled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Вийти з NEXOLAB" }));
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("shows the alerts link only when the selected membership grants alerts.read", () => {
    const allowed = { ...session.memberships[0], permissions: ["alerts.read" as const] };
    const allowedSession = { ...session, memberships: [allowed, session.memberships[1]] };
    const { rerender } = render(
      <Topbar
        title="Огляд"
        onMenuOpen={vi.fn()}
        securitySession={allowedSession}
        selectedMembership={allowed}
      />,
    );
    expect(screen.getByRole("link", { name: "Відкрити тривоги" })).toHaveAttribute("href", "/alerts");
    rerender(
      <Topbar
        title="Огляд"
        onMenuOpen={vi.fn()}
        securitySession={allowedSession}
        selectedMembership={session.memberships[1]}
      />,
    );
    expect(screen.queryByRole("link", { name: "Відкрити тривоги" })).not.toBeInTheDocument();
  });

  it("presents the verified name and Ukrainian role without the seeded organization", () => {
    const member = {
      ...session.memberships[0],
      organizationName: " Default   organization ",
      roles: ["administrator" as const],
    };
    const identity = { ...session.identity, displayName: "Наталія Левчук" };
    render(
      <Topbar
        title="Огляд"
        onMenuOpen={vi.fn()}
        securitySession={{ ...session, identity, memberships: [member] }}
        selectedMembership={member}
        onOrganizationChange={vi.fn()}
        onSignOut={vi.fn()}
      />,
    );
    const name = screen.getByText("Наталія Левчук");
    expect(name.closest("[data-organization-id]")).toHaveAttribute("data-organization-id", "org-1");
    expect(screen.getByText("НЛ")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("Адміністратор")).toBeVisible();
    expect(screen.queryByText(/default organization|administrator/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Вийти з NEXOLAB" })).toBeEnabled();
  });

  it("uses the verified email without inventing a role", () => {
    const member = { ...session.memberships[0], organizationName: "Default organization", roles: [] };
    const identity = { ...session.identity, displayName: null, email: "olha@example.test" };
    render(
      <Topbar
        title="Огляд"
        onMenuOpen={vi.fn()}
        securitySession={{ ...session, identity, memberships: [member] }}
        selectedMembership={member}
      />,
    );
    expect(screen.getByText("olha@example.test")).toBeVisible();
    expect(screen.getByText("O")).toHaveAttribute("aria-hidden", "true");
    expect(screen.queryByText(/Спостерігач|Default organization/)).not.toBeInTheDocument();
  });

  it("keeps a distinct seed choice and the original membership IDs when switching", () => {
    const members = session.memberships.map((member, i) => ({
      ...member,
      organizationName: i ? "Основна організація" : "Default organization",
    }));
    const select = vi.fn();
    render(
      <Topbar
        title="Огляд"
        onMenuOpen={vi.fn()}
        securitySession={{ ...session, memberships: members }}
        selectedMembership={members[1]}
        onOrganizationChange={select}
      />,
    );
    expect(screen.getByRole("option", { name: "Основна організація (org-1)" })).toHaveValue("org-1");
    expect(screen.getByRole("option", { name: "Основна організація" })).toHaveValue("org-2");
    expect(screen.queryByText(/default organization/i)).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: "Організація" }), { target: { value: "org-1" } });
    expect(select).toHaveBeenCalledExactlyOnceWith("org-1");
  });

  it("shows a single organization as context without a redundant selector", () => {
    render(
      <Topbar
        title="Огляд"
        onMenuOpen={vi.fn()}
        securitySession={{ ...session, memberships: [session.memberships[0]] }}
        selectedMembership={session.memberships[0]}
        onOrganizationChange={vi.fn()}
      />,
    );
    expect(screen.getByText("Організація 1")).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("keeps named session creation callbacks and supports hiding the action", () => {
    const create = vi.fn();
    const { rerender } = render(<Topbar title="Огляд" onMenuOpen={vi.fn()} onCreateSession={create} />);
    fireEvent.click(screen.getByRole("button", { name: "Нова сесія" }));
    expect(create).toHaveBeenCalledTimes(1);
    rerender(<Topbar title="Огляд" onMenuOpen={vi.fn()} showCreateSession={false} />);
    expect(screen.queryByRole("button", { name: "Нова сесія" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Нова сесія" })).not.toBeInTheDocument();
  });
});

it("observes a pending operation from another route without a local account boundary", () => {
  let release!: () => void;
  act(() => {
    release = beginAccountOperation();
  });
  try {
    render(
      <Topbar
        title="Огляд"
        onMenuOpen={vi.fn()}
        securitySession={session}
        selectedMembership={session.memberships[0]}
        onOrganizationChange={vi.fn()}
        onSignOut={vi.fn()}
      />,
    );
    expect(screen.getByRole("combobox", { name: "Організація" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Вийти з NEXOLAB" })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Операція з випробуванням триває");
  } finally {
    act(() => release());
  }
});
