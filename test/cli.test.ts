import { describe, expect, test } from "bun:test";
import { execSync, spawnSync } from "node:child_process";
import { join } from "node:path";
import { mkdtempSync, statSync } from "node:fs";
import { createGitRepo } from "./fixture.ts";

const cliPath = join(import.meta.dir, "..", "src", "cli.ts");

function runCli(args: string[]): { stdout: string; exitCode: number } {
  const result = spawnSync("bun", [cliPath, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return {
    stdout: `${result.stdout ?? ""}${result.stderr ?? ""}`,
    exitCode: result.status ?? -1,
  };
}

function oneCommitRepo(message: string, isoDate: string): string {
  return createGitRepo([
    { message, committerDate: isoDate, authorDate: isoDate },
  ]);
}

function quote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

describe("cli", () => {
  test("plan prints interleaved sequence and writes nothing", () => {
    const alpha = oneCommitRepo("alpha one", "2026-01-01T10:00:00+01:00");
    const beta = oneCommitRepo("beta one", "2026-01-01T11:00:00+01:00");

    const { stdout, exitCode } = runCli(["plan", alpha, beta]);

    expect(exitCode).toBe(0);
    expect(stdout.indexOf("alpha one")).toBeLessThan(
      stdout.indexOf("beta one"),
    );
  });

  test("merge builds monorepo and runs verify automatically", () => {
    const alpha = oneCommitRepo("alpha one", "2026-01-01T10:00:00+01:00");
    const beta = oneCommitRepo("beta one", "2026-01-01T11:00:00+01:00");
    const outputDir = join("/tmp", `frankenstein-merge-${Date.now()}`);

    const { stdout, exitCode } = runCli([
      "merge",
      alpha,
      beta,
      "-o",
      outputDir,
    ]);

    expect(exitCode).toBe(0);
    expect(stdout).toContain("verified");
    const log = execSync(`git log --format=%s`, {
      cwd: outputDir,
      encoding: "utf8",
    })
      .trim()
      .split("\n");
    expect(log).toEqual(["beta one", "alpha one"]);
  });

  test("--root <dir> nests project dirs under that dir", () => {
    const alpha = oneCommitRepo("alpha one", "2026-01-01T10:00:00+01:00");
    const outputDir = join("/tmp", `frankenstein-merge-${Date.now()}`);
    const repoName =
      alpha
        .split("/")
        .filter((part) => part.length > 0)
        .at(-1) ?? "";

    runCli(["merge", alpha, "-o", outputDir, "--root", "tools"]);

    const tree = execSync(`git ls-tree --name-only HEAD`, {
      cwd: outputDir,
      encoding: "utf8",
    }).trim();
    expect(tree).toBe("tools");
    expect(
      execSync(`git ls-tree --name-only HEAD:tools`, {
        cwd: outputDir,
        encoding: "utf8",
      }).trim(),
    ).toBe(repoName);
  });

  test("manifest is written without any flag", () => {
    const alpha = oneCommitRepo("alpha one", "2026-01-01T10:00:00+01:00");
    const outputDir = join("/tmp", `frankenstein-merge-${Date.now()}`);
    const repoName =
      alpha
        .split("/")
        .filter((part) => part.length > 0)
        .at(-1) ?? "";

    runCli(["merge", alpha, "-o", outputDir]);

    const manifest = JSON.parse(
      execSync(`cat ${join(outputDir, "frankenstein.manifest.json")}`, {
        encoding: "utf8",
      }),
    );
    const sourceTip = execSync(`git rev-parse HEAD`, {
      cwd: alpha,
      encoding: "utf8",
    }).trim();
    expect(manifest.sources).toHaveLength(1);
    expect(manifest.sources[0].name).toBe(repoName);
    expect(manifest.sources[0].prefix).toBe(`${repoName}/`);
    expect(manifest.sources[0].tipHash).toBe(sourceTip);
    expect(manifest.plan).toHaveLength(1);
  });

  test("manifest is written read-only", () => {
    const alpha = oneCommitRepo("alpha one", "2026-01-01T10:00:00+01:00");
    const outputDir = join("/tmp", `frankenstein-merge-${Date.now()}`);

    runCli(["merge", alpha, "-o", outputDir]);

    const mode =
      statSync(join(outputDir, "frankenstein.manifest.json")).mode & 0o777;
    expect(mode).toBe(0o444);
  });

  test("--as name=path overrides prefix", () => {
    const alpha = oneCommitRepo("alpha one", "2026-01-01T10:00:00+01:00");
    const outputDir = join("/tmp", `frankenstein-merge-${Date.now()}`);

    runCli(["merge", alpha, "-o", outputDir, "--as", `tools=${alpha}`]);

    const tree = execSync(`git ls-tree --name-only HEAD`, {
      cwd: outputDir,
      encoding: "utf8",
    }).trim();
    expect(tree).toBe("tools");
  });

  test("--layout flag is removed and errors loudly", () => {
    const alpha = oneCommitRepo("alpha one", "2026-01-01T10:00:00+01:00");
    const outputDir = join("/tmp", `frankenstein-merge-${Date.now()}`);

    const { exitCode } = runCli([
      "merge",
      alpha,
      "-o",
      outputDir,
      "--layout",
      "packages",
    ]);

    expect(exitCode).toBe(1);
  });

  test("verify without manifest fails with a readable message", () => {
    const alpha = oneCommitRepo("alpha one", "2026-01-01T10:00:00+01:00");
    const outputDir = join("/tmp", `frankenstein-merge-${Date.now()}`);

    runCli(["merge", alpha, "-o", outputDir]);
    execSync(`rm ${quote(join(outputDir, "frankenstein.manifest.json"))}`);

    const { stdout, exitCode } = runCli(["verify", outputDir]);

    expect(exitCode).toBe(1);
    expect(stdout).toContain("no manifest at");
  });

  test("a source path that is not a git repo fails with a readable message", () => {
    const alpha = oneCommitRepo("alpha one", "2026-01-01T10:00:00+01:00");
    const notARepo = mkdtempSync(join("/tmp", "notarepo-"));

    const { stdout, exitCode } = runCli([
      "merge",
      alpha,
      notARepo,
      "-o",
      join("/tmp", `frankenstein-merge-${Date.now()}`),
    ]);

    expect(exitCode).toBe(1);
    expect(stdout).toContain(notARepo);
  });

  test("a git repo without main fails with a readable message", () => {
    const alpha = oneCommitRepo("alpha one", "2026-01-01T10:00:00+01:00");
    const otherBranch = mkdtempSync(join("/tmp", "nomain-"));
    execSync(`git init -q -b master ${quote(otherBranch)}`);

    const { stdout, exitCode } = runCli([
      "merge",
      alpha,
      otherBranch,
      "-o",
      join("/tmp", `frankenstein-merge-${Date.now()}`),
    ]);

    expect(exitCode).toBe(1);
    expect(stdout).toContain("main");
  });

  test("two repos with the same folder name fail with guidance", () => {
    const alpha = oneCommitRepo("alpha one", "2026-01-01T10:00:00+01:00");
    execSync(
      `mkdir -p /tmp/collide-x && cp -r ${quote(alpha)} /tmp/collide-x/`,
    );

    const { stdout, exitCode } = runCli([
      "merge",
      alpha,
      `/tmp/collide-x/${alpha.split("/").at(-1)}`,
      "-o",
      join("/tmp", `frankenstein-merge-${Date.now()}`),
    ]);

    expect(exitCode).toBe(1);
    expect(stdout).toContain("same folder name");
  });

  test("sources remain read-only after merge", () => {
    const alpha = oneCommitRepo("alpha one", "2026-01-01T10:00:00+01:00");
    const before = execSync(`git rev-parse HEAD`, {
      cwd: alpha,
      encoding: "utf8",
    });
    const outputDir = join("/tmp", `frankenstein-merge-${Date.now()}`);

    runCli(["merge", alpha, "-o", outputDir]);

    const after = execSync(`git rev-parse HEAD`, {
      cwd: alpha,
      encoding: "utf8",
    });
    expect(after).toBe(before);
  });

  test("source names with .git suffix are stripped", () => {
    const alpha = oneCommitRepo("alpha one", "2026-01-01T10:00:00+01:00");
    const outputDir = join("/tmp", `frankenstein-merge-${Date.now()}`);

    execSync(`cp -r ${quote(alpha)} ${quote(`${alpha}.git`)}`);

    runCli(["merge", `${alpha}.git`, "-o", outputDir]);

    const repoName =
      alpha
        .split("/")
        .filter((part) => part.length > 0)
        .at(-1) ?? "";
    const tree = execSync(`git ls-tree --name-only HEAD`, {
      cwd: outputDir,
      encoding: "utf8",
    }).trim();
    expect(tree).toBe(repoName);
  });

  test("verify command re-checks a monorepo", () => {
    const alpha = oneCommitRepo("alpha one", "2026-01-01T10:00:00+01:00");
    const outputDir = join("/tmp", `frankenstein-merge-${Date.now()}`);

    runCli(["merge", alpha, "-o", outputDir]);
    const { exitCode } = runCli(["verify", outputDir]);

    expect(exitCode).toBe(0);
  });
});
