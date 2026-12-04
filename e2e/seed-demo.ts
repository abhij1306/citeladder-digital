import { execFileSync } from "node:child_process";

export default function seedDemo(): void {
  if (!process.env["DATABASE_URL"]) return;
  execFileSync("pnpm", ["--filter", "@citeladder/worker", "db:seed"], { stdio: "ignore", timeout: 180_000 });
}
