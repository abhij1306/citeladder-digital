import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { Home } from "lucide-react";
import { afterEach, describe, expect, it } from "vitest";
import type { ReactNode } from "react";
import {
  Absence,
  AiSummary,
  Badge,
  Button,
  ChartCard,
  Delta,
  EmptyState,
  ErrorState,
  Field,
  KpiRow,
  LinkProvider,
  PageFrame,
  PageHeader,
  Sidebar,
  SidebarGroup,
  SidebarItem,
  SidebarNav,
  Skeleton,
  Stat,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableRowLink,
  Tabs,
  TabsList,
  TabsTrigger,
  Text,
} from "../index";

afterEach(cleanup);

describe("Text", () => {
  it("renders a role as one token set and a secondary ink", () => {
    render(
      <Text as="p" variant="figure" tone="secondary">
        ₹4.8L
      </Text>,
    );
    const figure = screen.getByText("₹4.8L");
    expect(figure.tagName).toBe("P");
    expect(figure.className).toContain("text-2xl leading-8 font-medium tabular-nums");
    expect(figure.className).toContain("text-muted-foreground");
  });
});

describe("Button", () => {
  it("fills only the primary action with the accent and keeps the soft edge on others", () => {
    render(
      <>
        <Button variant="primary">Approve</Button>
        <Button>Edit amounts</Button>
      </>,
    );
    expect(screen.getByRole("button", { name: "Approve" }).className).toContain("bg-primary");
    const secondary = screen.getByRole("button", { name: "Edit amounts" });
    expect(secondary.className).toContain("shadow-control");
    expect(secondary.className).toContain("h-8");
    expect(secondary.getAttribute("type")).toBe("button");
  });
});

describe("Status chips", () => {
  it("pair every status hue with a glyph and a word", () => {
    render(<Badge tone="negative">Needs attention</Badge>);
    const chip = screen.getByText("Needs attention").parentElement;
    expect(chip?.querySelector("svg")).not.toBeNull();
    expect(chip?.className).toContain("text-negative");
  });

  it("say the direction of a change in words", () => {
    render(<Delta change={{ trend: "up", good: true, text: "18%" }} />);
    expect(screen.getByText("Up").className).toContain("sr-only");
    expect(screen.getByText("Up").parentElement?.textContent).toBe("Up18%");
  });
});

describe("KPI row", () => {
  it("takes one column per figure when wide and avoids a 2 + 1 orphan when odd", () => {
    const { container } = render(
      <KpiRow>
        <Stat label="A" value="1" />
        <Stat label="B" value="2" />
        <Stat label="C" value="3" />
      </KpiRow>,
    );
    const grid = container.querySelector("dl")?.className ?? "";
    expect(grid).toContain("lg:grid-flow-col");
    expect(grid).toContain("sm:[&:has(>:last-child:nth-child(odd))]:grid-cols-1");
  });

  it("shows label and value as a term and its description", () => {
    render(
      <KpiRow>
        <Stat
          label="Attributed revenue"
          value="₹4.8L"
          change={{ trend: "up", good: true, text: "18%" }}
          hint="214 orders"
        />
        <Stat label="Spend" value="₹1.26L" />
      </KpiRow>,
    );
    const terms = screen.getAllByRole("term").map((term) => term.textContent);
    expect(terms[0]).toContain("Attributed revenue");
    expect(screen.getByRole("button", { name: "About Attributed revenue" })).toBeDefined();
    expect(screen.getAllByRole("definition")[1]?.textContent).toBe("₹1.26L");
  });
});

describe("Tabs", () => {
  it("put counts in brackets after the label", () => {
    render(
      <Tabs defaultValue="review">
        <TabsList aria-label="Action status">
          <TabsTrigger value="review" label="To review" count={12} />
          <TabsTrigger value="verified" label="Verified" count={19} />
        </TabsList>
      </Tabs>,
    );
    expect(screen.getByRole("tab", { name: "To review (12)", selected: true })).toBeDefined();
    expect(screen.getByRole("tab", { name: "Verified (19)", selected: false })).toBeDefined();
  });
});

describe("Table", () => {
  it("renders 36 px heads and 40 px rows with numeric cells aligned to the end", () => {
    render(
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead identity>Channel</TableHead>
            <TableHead numeric>Spend</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell identity>Meta ads</TableCell>
            <TableCell numeric>₹78,000</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    expect(screen.getByRole("columnheader", { name: "Spend" }).className).toContain("h-9");
    const cell = screen.getByRole("cell", { name: "₹78,000" });
    expect(cell.className).toContain("h-10");
    expect(cell.className).toContain("text-right");
  });
});

describe("Shell parts", () => {
  it("marks the current page in the sidebar", () => {
    render(
      <Sidebar>
        <SidebarNav label="Main navigation">
          <SidebarGroup>
            <SidebarItem href="/c/demo" icon={Home} label="Home" current />
            <SidebarItem href="/c/demo/actions" icon={Home} label="Actions" count={12} />
          </SidebarGroup>
        </SidebarNav>
      </Sidebar>,
    );
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    expect(within(nav).getByRole("link", { name: "Home" }).getAttribute("aria-current")).toBe("page");
    expect(
      within(nav)
        .getByRole("link", { name: /^Actions,\s?12$/ })
        .getAttribute("aria-current"),
    ).toBeNull();
  });

  it("gives every page one h1 under its breadcrumbs", () => {
    render(<PageHeader title="Revenue truth" crumbs={[{ label: "Demo Home Textiles" }, { label: "Insights" }]} />);
    expect(screen.getByRole("heading", { level: 1, name: "Revenue truth" })).toBeDefined();
    expect(within(screen.getByRole("navigation", { name: "Breadcrumb" })).getByText("Insights")).toBeDefined();
  });
});

describe("AI summary", () => {
  it("labels the sentence and links to its Actions", () => {
    render(<AiSummary action={{ label: "Review Action", href: "/c/demo/actions/1" }}>1 Action raised.</AiSummary>);
    const banner = screen.getByRole("complementary", { name: "AI summary" });
    expect(within(banner).getByRole("link", { name: "Review Action" }).getAttribute("href")).toBe("/c/demo/actions/1");
  });
});

describe("States", () => {
  it("say what is true and offer one next step", () => {
    render(
      <EmptyState title="No orders yet" action={<Button variant="primary">Connect Shopify</Button>}>
        Shopify syncs every hour.
      </EmptyState>,
    );
    expect(screen.getByRole("heading", { name: "No orders yet" })).toBeDefined();
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  it("keep failures inline with a reference", () => {
    render(<ErrorState what="Revenue did not load." reference="req_42" retry={<Button>Retry</Button>} copy={null} />);
    expect(screen.getByRole("alert").textContent).toContain("Ref req_42");
  });

  it("hide skeleton blocks from assistive technology", () => {
    const { container } = render(<Skeleton className="h-8 w-24" />);
    expect(container.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
  });
});

describe("Chart card", () => {
  it("describes its chart in text and shows legend figures", () => {
    render(
      <ChartCard
        title="Claimed vs matched revenue"
        description="Meta ads claimed ₹2.9L; ₹2.1L matched Shopify."
        legend={[
          { series: "chart-3", label: "Platform claim", value: "₹6.1L" },
          { series: "chart-1", label: "Matched to Shopify", value: "₹4.8L" },
        ]}
      >
        <div />
      </ChartCard>,
    );
    expect(screen.getByRole("heading", { level: 2, name: "Claimed vs matched revenue" })).toBeDefined();
    expect(screen.getByText("Meta ads claimed ₹2.9L; ₹2.1L matched Shopify.").tagName).toBe("FIGCAPTION");
    expect(screen.getByText("₹4.8L")).toBeDefined();
  });
});

describe("form fields, absence and the page frame", () => {
  it("links a field's error and help to its input and marks it invalid", () => {
    render(<Field id="slug" name="slug" label="Client ID" help="Used in links." error="Use lower-case letters." />);
    const input = screen.getByLabelText("Client ID");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe("slug-error slug-help");
    expect(screen.getByText("Use lower-case letters.").id).toBe("slug-error");
  });

  it("keeps its own help and error ids when a caller adds a description", () => {
    render(<Field id="email" label="Email" error="Enter an email." aria-describedby="email-note" />);
    expect(screen.getByLabelText("Email").getAttribute("aria-describedby")).toBe("email-error email-note");
  });

  it("leaves a valid field unmarked", () => {
    render(<Field id="name" name="name" label="Name" />);
    const input = screen.getByLabelText("Name");
    expect(input.hasAttribute("aria-invalid")).toBe(false);
    expect(input.hasAttribute("aria-describedby")).toBe(false);
  });

  it("renders an absent value as a dash with its reason for assistive technology", () => {
    render(<Absence reason="not_connected" />);
    expect(screen.getByText("not connected").className).toContain("sr-only");
    expect(screen.getByTitle("not connected").textContent).toBe("—not connected");
  });

  it("names a busy page frame's main region and centres reading pages", () => {
    render(
      <PageFrame width="reading" busy label="Loading admin" header={<PageHeader title="Admin" />}>
        <p>Body</p>
      </PageFrame>,
    );
    const main = screen.getByRole("main", { name: "Loading admin" });
    expect(main.getAttribute("aria-busy")).toBe("true");
    expect(main.firstElementChild?.className).toContain("max-w-[1040px]");
  });

  it("renders a sidebar item through a custom link component", () => {
    function FakeLink(props: Readonly<{ href: string; children?: ReactNode }>) {
      return <a data-router="yes" {...props} />;
    }
    render(
      <ul>
        <SidebarItem as={FakeLink} href="/c/demo" icon={Home} label="Home" current />
      </ul>,
    );
    const link = screen.getByRole("link", { name: "Home" });
    expect(link.getAttribute("data-router")).toBe("yes");
    expect(link.getAttribute("aria-current")).toBe("page");
  });
});

describe("in-app links", () => {
  function RoutedAnchor(props: Readonly<{ href: string; children?: ReactNode }>) {
    return <a data-router="yes" {...props} />;
  }
  const routed = (name: string) => screen.getByRole("link", { name }).getAttribute("data-router");

  it("sends row, breadcrumb and summary links through the app's router", () => {
    render(
      <LinkProvider link={RoutedAnchor}>
        <PageHeader title="Action" crumbs={[{ label: "Actions", href: "/c/demo/actions" }]} />
        <AiSummary action={{ label: "Review Action", href: "/c/demo/actions/1" }}>1 Action raised.</AiSummary>
        <TableRowLink href="/c/demo/actions/2">Fix the price</TableRowLink>
      </LinkProvider>,
    );
    expect([routed("Actions"), routed("Review Action"), routed("Fix the price")]).toEqual(["yes", "yes", "yes"]);
    expect(screen.getByRole("link", { name: "Fix the price" }).className).toContain("after:inset-0");
  });

  it("keeps external, hash, download and new-tab links as plain anchors", () => {
    render(
      <LinkProvider link={RoutedAnchor}>
        <TableRowLink href="https://example.com/a">External</TableRowLink>
        <TableRowLink href="//example.com/a">Other host</TableRowLink>
        <TableRowLink href="#orders">Section</TableRowLink>
        <TableRowLink href="/api/c/demo/costs" download>
          Sheet
        </TableRowLink>
        <TableRowLink href="/c/demo" target="_blank">
          New tab
        </TableRowLink>
      </LinkProvider>,
    );
    expect(["External", "Other host", "Section", "Sheet", "New tab"].map(routed)).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  it("falls back to anchors outside a provider", () => {
    render(<TableRowLink href="/c/demo/actions/2">Fix the price</TableRowLink>);
    expect(routed("Fix the price")).toBeNull();
  });
});

describe("Switch", () => {
  it("is a labelled switch that reports its state and toggles on click", () => {
    const changes: boolean[] = [];
    render(<Switch aria-label="Revenue truth" defaultChecked onCheckedChange={(on) => changes.push(on)} />);
    const toggle = screen.getByRole("switch", { name: "Revenue truth" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(changes).toEqual([false]);
  });
});
