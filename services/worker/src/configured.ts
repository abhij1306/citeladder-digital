export type Configured<T> =
  | { readonly kind: "ok"; readonly value: T }
  | { readonly kind: "not_configured" }
  | { readonly kind: "invalid"; readonly reason: string };

export type Unavailable = Exclude<Configured<never>, { kind: "ok" }>;

export const NOT_CONFIGURED = { kind: "not_configured" } as const;

export function configured<T>(build: () => T | null): Configured<T> {
  try {
    const value = build();
    return value === null ? NOT_CONFIGURED : { kind: "ok", value };
  } catch (error) {
    return { kind: "invalid", reason: error instanceof Error ? error.message : String(error) };
  }
}
