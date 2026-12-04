import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/clean-template.ts",
  out: "./clean/migrations",
  schemaFilter: ["c_template"],
});
