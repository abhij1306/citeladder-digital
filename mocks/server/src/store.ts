export type WriteRecord = {
  readonly at: string;
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
};

export type WriteInput = Omit<WriteRecord, "at">;

export type MockStore = {
  readonly record: (input: WriteInput) => WriteRecord;
  readonly writes: () => readonly WriteRecord[];
  readonly reset: () => void;
};

export function createStore(clock: () => Date = () => new Date()): MockStore {
  let writes: readonly WriteRecord[] = [];
  return {
    record: (input) => {
      const entry = { ...input, at: clock().toISOString() };
      writes = [...writes, entry];
      return entry;
    },
    writes: () => writes,
    reset: () => {
      writes = [];
    },
  };
}
