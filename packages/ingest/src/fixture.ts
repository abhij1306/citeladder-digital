import type { AirbyteSource, AirbyteStream } from "@citeladder/core";
import type { Database } from "@citeladder/db";
import { TARGET_SOURCES, type Ingestor } from "./ingestor.ts";
import { rawTableName, replaceRawStream } from "./raw.ts";

export type FixtureStreams = (clientId: string, source: AirbyteSource) => readonly AirbyteStream[] | null;

export function createFixtureIngestor(db: Database, streamsFor: FixtureStreams): Ingestor {
  return {
    ingest: async ({ clientId, target }) => {
      const loaded = TARGET_SOURCES[target].map((source) => streamsFor(clientId, source));
      if (loaded.some((streams) => streams === null)) return { kind: "skipped", reason: "no fixture for client" };
      const extractedAt = new Date();
      const streams = loaded.flatMap((entry) => entry ?? []);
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
