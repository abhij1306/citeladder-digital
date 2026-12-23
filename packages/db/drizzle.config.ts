import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: ["./src/schema.ts", "./src/creator-schema.ts", "./src/alert-schema.ts"],
  out: "./migrations",
  schemaFilter: ["core"],
});
