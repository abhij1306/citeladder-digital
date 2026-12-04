import { execFileSync } from "node:child_process";

export default function seedDemo(): void {
  execFileSync("pnpm", ["--filter", "@citeladder/worker", "db:seed"], { stdio: "ignore", timeout: 180_000 });
}
