import type { Database } from "@citeladder/db";
import { airbyteStreams, type DemoData } from "@citeladder/mocks-server/airbyte";
import { TARGET_SOURCES, type Ingestor } from "./ingestor.ts";
import { rawTableName, replaceRawStream } from "./raw.ts";

export type FixtureSource = (clientId: string) => DemoData | null;

export function createFixtureIngestor(db: Database, fixtureFor: FixtureSource): Ingestor {
  return {
    ingest: async ({ clientId, target }) => {
      const data = fixtureFor(clientId);
      if (data === null) return { kind: "skipped", reason: "no fixture for client" };
      const extractedAt = new Date();
      const streams = TARGET_SOURCES[target].flatMap((source) => airbyteStreams(data, source));
      const counts = await db.transaction((tx) =>
        streams.reduce<Promise<Record<string, number>>>(async (previous, stream) => {
          const done = await previous;
          const name = { source: stream.source, stream: stream.stream };
          const count = await replaceRawStream(tx, { slug: clientId, name, extractedAt }, stream.records);
          return { ...done, [rawTableName(name)]: count };
        }, Promise.resolve({})),
      );
      return { kind: "loaded", streams: counts };
    },
  };
}
