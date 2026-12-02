import { describe, expect, test } from "bun:test";
import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createGitRepo } from "./fixture.ts";
import { collectChain } from "../src/collect.ts";
import { interleave } from "../src/order.ts";
import { replay } from "../src/replay.ts";
import { buildManifest, verify } from "../src/verify.ts";

function git(repoPath: string, command: string): string {
  return execSync(`git ${command}`, { cwd: repoPath, encoding: "utf8" });
}

function twoRepoSetup() {
  const repoAlpha = createGitRepo([
    {
      message: "alpha one",
      files: { "a.txt": "a" },
      committerDate: "2026-01-01T10:00:00+01:00",
      authorDate: "2026-01-01T10:00:00+01:00",
    },
    {
      message: "alpha two",
      files: { "a.txt": "a2" },
      committerDate: "2026-01-01T12:00:00+01:00",
      authorDate: "2026-01-01T12:00:00+01:00",
    },
  ]);
  const repoBeta = createGitRepo([
    {
      message: "beta one",
      files: { "b.txt": "b" },
      committerDate: "2026-01-01T11:00:00+01:00",
      authorDate: "2026-01-01T11:00:00+01:00",
    },
  ]);
  const plan = interleave([
    collectChain(repoAlpha, "alpha"),
    collectChain(repoBeta, "beta"),
  ]);
  const output = replay(
    plan,
    { alpha: repoAlpha, beta: repoBeta },
    { alpha: "alpha/", beta: "beta/" },
  );
  return { plan, output };
}

describe("verify", () => {
  test("passes on a correctly built monorepo", () => {
    const { plan, output } = twoRepoSetup();

    expect(() => verify(buildManifest(plan), output)).not.toThrow();
  });

  test("tampered final tree fails naming the project", () => {
    const { plan, output } = twoRepoSetup();
    const manifest = buildManifest(plan);
    writeFileSync(join(output, "alpha", "a.txt"), "TAMPERED");
    execSync(`git add -A && git commit -qm tamper`, { cwd: output });

    expect(() => verify(manifest, output)).toThrow(/alpha/);
  });

  test("plan sequence violating manifest order fails", () => {
    const { plan, output } = twoRepoSetup();
    const manifest = buildManifest(plan);
    const swapped = {
      ...manifest,
      plan: [manifest.plan[0], manifest.plan[2], manifest.plan[1]],
    };

    expect(() => verify(swapped, output)).toThrow(/order/);
  });
});
