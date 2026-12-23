import type { AgencyProfile } from "@citeladder/db";
import type { BadgeTone } from "@citeladder/ui";
import { Document, Font, Image, Page, renderToBuffer, StyleSheet, Text, View } from "@react-pdf/renderer";
import { ABSENCE_WORDS, formatLocalDate, type Display, type ReportWork } from "@citeladder/core";
import { join } from "node:path";
import type { ReactNode } from "react";
import { comparedWith, type ReportChannel, type ReportFigure, type ReportView } from "./reports";

const COLORS = {
  ink: "#111111",
  muted: "#525252",
  line: "#d4d4d4",
  sunken: "#f4f4f4",
  bar: "#3b4a5a",
} as const;

const VERDICT_INK: Readonly<Record<BadgeTone, string>> = {
  positive: "#0b6b4f",
  negative: "#b3261e",
  warning: "#8a5300",
  neutral: COLORS.muted,
  info: COLORS.muted,
  ai: COLORS.muted,
};

const styles = StyleSheet.create({
  page: {
    fontFamily: ["Geist", "Noto Sans Devanagari"],
    fontSize: 10,
    color: COLORS.ink,
    paddingTop: 40,
    paddingBottom: 64,
    paddingHorizontal: 44,
  },
  body: { fontSize: 10, lineHeight: 1.45 },
  brand: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.line,
  },
  logo: { height: 32, maxWidth: 170, objectFit: "contain", objectPosition: "left" },
  agency: { fontSize: 12, fontWeight: 500 },
  title: { fontSize: 24, lineHeight: 1.2, marginTop: 26 },
  covers: { fontSize: 12, color: COLORS.muted, marginTop: 4 },
  summary: { fontSize: 11.5, lineHeight: 1.55, marginTop: 16 },
  heading: { fontSize: 14, fontWeight: 500, lineHeight: 1.3 },
  section: { marginTop: 24 },
  muted: { color: COLORS.muted },
  figures: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 10 },
  figure: { width: 248, borderWidth: 1, borderColor: COLORS.line, borderRadius: 6, padding: 12 },
  value: { fontSize: 20, fontWeight: 500, lineHeight: 1.3, marginTop: 2 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    borderTopWidth: 1,
    borderTopColor: COLORS.line,
    paddingVertical: 7,
  },
  head: { flexDirection: "row", paddingVertical: 6, marginTop: 8, color: COLORS.muted, fontSize: 9 },
  name: { flex: 1, paddingRight: 8 },
  number: { width: 72, textAlign: "right" },
  track: { width: 96, height: 6, backgroundColor: COLORS.sunken, marginLeft: 8 },
  foot: {
    position: "absolute",
    bottom: 28,
    left: 44,
    right: 44,
    flexDirection: "row",
    justifyContent: "space-between",
    fontSize: 8.5,
    color: COLORS.muted,
  },
});

export type ReportPaper = {
  readonly clientName: string;
  readonly agency: AgencyProfile | null;
  readonly summary: string;
  readonly takenOn: string;
  readonly sample: boolean;
  readonly view: ReportView;
};

function Section({ title, lead, children }: Readonly<{ title: string; lead: ReactNode; children?: ReactNode }>) {
  return (
    <View style={styles.section}>
      <View wrap={false}>
        <Text style={styles.heading}>{title}</Text>
        {lead}
      </View>
      {children}
    </View>
  );
}

function Brand({ agency }: Readonly<{ agency: AgencyProfile }>) {
  return (
    <View style={styles.brand}>
      {agency.logo === null ? (
        <View />
      ) : (
        <Image
          src={{ data: agency.logo.bytes, format: agency.logo.type === "image/png" ? "png" : "jpg" }}
          style={styles.logo}
        />
      )}
      <Text style={styles.agency}>{agency.name}</Text>
    </View>
  );
}

function Figure({ figure, previousName }: Readonly<{ figure: ReportFigure; previousName: string }>) {
  return (
    <View style={styles.figure} wrap={false}>
      <Text style={styles.muted}>{figure.label}</Text>
      <Text style={styles.value}>{figure.value ?? sentence(ABSENCE_WORDS.not_measured)}</Text>
      {figure.change === null ? null : <Text>{sentence(comparedWith({ change: figure.change, previousName }))}</Text>}
      {figure.target === null ? null : (
        <Text>
          {`Goal: ${figure.target}`}
          {figure.verdict === null ? null : (
            <Text
              style={{ color: VERDICT_INK[figure.verdict.tone], fontWeight: 500 }}
            >{`  ${figure.verdict.word}`}</Text>
          )}
        </Text>
      )}
    </View>
  );
}

function sentence(text: string): string {
  return `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`;
}

function shownText(value: Display): string {
  return value.kind === "shown" ? value.text : sentence(ABSENCE_WORDS[value.reason]);
}

function ChannelRow({ channel }: Readonly<{ channel: ReportChannel }>) {
  return (
    <View style={styles.row} wrap={false}>
      <Text style={styles.name}>{channel.label}</Text>
      <Text style={styles.number}>{shownText(channel.spend)}</Text>
      <Text style={styles.number}>{shownText(channel.revenue)}</Text>
      <Text style={styles.number}>{shownText(channel.cost)}</Text>
      <Text style={styles.number}>{channel.results}</Text>
      <View style={styles.track}>
        <View style={{ width: `${channel.share * 100}%`, height: 6, backgroundColor: COLORS.bar }} />
      </View>
    </View>
  );
}

function ChannelHead({ counted }: Readonly<{ counted: ReportView["counted"] }>) {
  return (
    <View style={styles.head}>
      <Text style={styles.name}>Channel</Text>
      <Text style={styles.number}>Spend</Text>
      <Text style={styles.number}>Sales</Text>
      <Text style={styles.number}>{counted === "Orders" ? "Cost per order" : "Cost per lead"}</Text>
      <Text style={styles.number}>{counted}</Text>
      <View style={{ width: 104 }} />
    </View>
  );
}

function ChannelNotes({ notes }: Readonly<{ notes: readonly string[] }>) {
  return notes.map((note) => (
    <Text key={note} style={[styles.muted, { marginTop: 8 }]}>
      {note}
    </Text>
  ));
}

const CHANNELS_TITLE = "Where results came from";

function ChannelTable({ view }: Readonly<{ view: ReportView }>) {
  const [first, ...rest] = view.channels;
  if (first === undefined) {
    return view.notes.length === 0 ? null : (
      <Section title={CHANNELS_TITLE} lead={<ChannelNotes notes={view.notes} />} />
    );
  }
  return (
    <Section
      title={CHANNELS_TITLE}
      lead={
        <>
          <ChannelHead counted={view.counted} />
          <ChannelRow channel={first} />
        </>
      }
    >
      {rest.map((channel) => (
        <ChannelRow key={channel.key} channel={channel} />
      ))}
      <ChannelNotes notes={view.notes} />
    </Section>
  );
}

function WorkRow({ item, by }: Readonly<{ item: ReportWork; by: string }>) {
  return (
    <View style={[styles.row, { alignItems: "flex-start" }]} wrap={false}>
      <View style={styles.name}>
        <Text>{item.title}</Text>
        {item.result === null ? null : <Text style={styles.muted}>{item.result}</Text>}
      </View>
      <Text style={styles.muted}>{`${by}${formatLocalDate(item.on)}`}</Text>
    </View>
  );
}

function WorkList({ title, work, by }: Readonly<{ title: string; work: readonly ReportWork[]; by: string }>) {
  const [first, ...rest] = work;
  if (first === undefined) return null;
  return (
    <Section
      title={title}
      lead={
        <View style={{ marginTop: 8 }}>
          <WorkRow item={first} by={by} />
        </View>
      }
    >
      {rest.map((item) => (
        <WorkRow key={item.id} item={item} by={by} />
      ))}
    </Section>
  );
}

function AboutNumbers({ view, takenOn }: Readonly<{ view: ReportView; takenOn: string }>) {
  return (
    <Section
      title="About these numbers"
      lead={
        <View style={{ marginTop: 6, gap: 3 }}>
          {view.missing.map((line) => (
            <Text key={line}>{line}</Text>
          ))}
          {view.figures.map((figure) => (
            <Text key={figure.key} style={styles.muted}>
              {`${figure.label}: ${figure.basis}`}
            </Text>
          ))}
          <Text style={styles.muted}>{`Figures were read on ${formatLocalDate(takenOn)}.`}</Text>
        </View>
      }
    />
  );
}

function Figures({ view }: Readonly<{ view: ReportView }>) {
  return (
    <Section
      title="Key results"
      lead={
        <View style={styles.figures}>
          {view.figures.map((figure) => (
            <Figure key={figure.key} figure={figure} previousName={view.previousName} />
          ))}
        </View>
      }
    />
  );
}

function Foot({ agency }: Readonly<{ agency: AgencyProfile | null }>) {
  const contact = agency === null ? "" : [agency.name, agency.contact].filter((part) => part !== "").join(" · ");
  return (
    <View style={styles.foot} fixed>
      <Text>{contact}</Text>
      <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
    </View>
  );
}

function Paper({ clientName, agency, summary, takenOn, sample, view }: Readonly<ReportPaper>) {
  return (
    <Document
      title={`${clientName}, ${view.title}`}
      language="en-IN"
      producer=""
      creator=""
      {...(agency === null ? {} : { author: agency.name })}
    >
      <Page size="A4" style={styles.page}>
        <View style={styles.body}>
          {agency === null ? null : <Brand agency={agency} />}
          <Text style={styles.title}>{clientName}</Text>
          <Text style={styles.covers}>{`Marketing report, ${view.covers}${sample ? " · Sample data" : ""}`}</Text>
          {summary === "" ? null : <Text style={styles.summary}>{summary}</Text>}
          <Figures view={view} />
          <ChannelTable view={view} />
          <WorkList title="What we did" work={view.done} by="" />
          <WorkList title="What comes next" work={view.next} by="By " />
          <AboutNumbers view={view} takenOn={takenOn} />
        </View>
        <Foot agency={agency} />
      </Page>
    </Document>
  );
}

const registered = new Set<string>();

function registerFonts(consoleRoot: string): void {
  if (registered.has(consoleRoot)) return;
  const modules = join(consoleRoot, "node_modules");
  const latin = join(modules, "geist/dist/fonts/geist-sans");
  const hindi = join(modules, "@fontsource/noto-sans-devanagari/files");
  Font.register({
    family: "Geist",
    fonts: [
      { src: join(latin, "Geist-Regular.ttf"), fontWeight: 400 },
      { src: join(latin, "Geist-Medium.ttf"), fontWeight: 500 },
    ],
  });
  Font.register({
    family: "Noto Sans Devanagari",
    fonts: [
      { src: join(hindi, "noto-sans-devanagari-devanagari-400-normal.woff"), fontWeight: 400 },
      { src: join(hindi, "noto-sans-devanagari-devanagari-500-normal.woff"), fontWeight: 500 },
    ],
  });
  Font.registerHyphenationCallback((word) => [word]);
  registered.add(consoleRoot);
}

export function reportPdf(paper: ReportPaper, consoleRoot: string): Promise<Buffer> {
  registerFonts(consoleRoot);
  return renderToBuffer(<Paper {...paper} />);
}
