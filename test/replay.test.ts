import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { execSync } from "node:child_process";
import { join } from "node:path";
import { createGitRepo } from "./fixture.ts";
import { collectChain } from "../src/collect.ts";
import { interleave } from "../src/order.ts";
import { replay } from "../src/replay.ts";

function git(repoPath: string, command: string): string {
  return execSync(`git ${command}`, { cwd: repoPath, encoding: "utf8" });
}

describe("replay", () => {
  test("two repos become one monorepo whose log interleaves by committer date", () => {
    const repoAlpha = createGitRepo([
      {
        message: "alpha one",
        authorDate: "2026-01-01T10:00:00+01:00",
        committerDate: "2026-01-01T10:00:00+01:00",
      },
      {
        message: "alpha two",
        authorDate: "2026-01-01T12:00:00+01:00",
        committerDate: "2026-01-01T12:00:00+01:00",
      },
    ]);
    const repoBeta = createGitRepo([
      {
        message: "beta one",
        authorDate: "2026-01-01T11:00:00+01:00",
        committerDate: "2026-01-01T11:00:00+01:00",
      },
    ]);

    const chainAlpha = collectChain(repoAlpha, "alpha");
    const chainBeta = collectChain(repoBeta, "beta");
    const plan = interleave([chainAlpha, chainBeta]);
    const output = replay(
      plan,
      { alpha: repoAlpha, beta: repoBeta },
      { alpha: "alpha/", beta: "beta/" },
    );

    const log = git(output, "log --format=%s");
    expect(log.trim().split("\n")).toEqual([
      "alpha two",
      "beta one",
      "alpha one",
    ]);
  });

  test("each commit only touches its project's prefix", () => {
    const repoAlpha = createGitRepo([
      {
        message: "alpha one",
        files: { "a.txt": "a" },
        committerDate: "2026-01-01T10:00:00+01:00",
        authorDate: "2026-01-01T10:00:00+01:00",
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

    expect(git(output, "ls-tree --name-only HEAD").trim().split("\n")).toEqual([
      "alpha",
      "beta",
    ]);
    expect(git(output, "ls-tree --name-only HEAD:alpha").trim()).toBe("a.txt");
    expect(git(output, "ls-tree --name-only HEAD:beta").trim()).toBe("b.txt");
  });

  test("final tree byte-matches each source tip under its prefix", () => {
    const repoAlpha = createGitRepo([
      {
        message: "one",
        committerDate: "2026-01-01T10:00:00+01:00",
        authorDate: "2026-01-01T10:00:00+01:00",
      },
      {
        message: "two",
        files: { "a.txt": "a2" },
        committerDate: "2026-01-01T12:00:00+01:00",
        authorDate: "2026-01-01T12:00:00+01:00",
      },
    ]);
    const repoBeta = createGitRepo([
      {
        message: "beta one",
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

    const alphaTipTree = git(repoAlpha, "rev-parse HEAD^{tree}").trim();
    const betaTipTree = git(repoBeta, "rev-parse HEAD^{tree}").trim();
    expect(git(output, `rev-parse HEAD:alpha`).trim()).toBe(alphaTipTree);
    expect(git(output, `rev-parse HEAD:beta`).trim()).toBe(betaTipTree);
  });

  test("working tree is checked out with all project files", () => {
    const repoAlpha = createGitRepo([
      {
        message: "alpha one",
        files: { "a.txt": "a" },
        committerDate: "2026-01-01T10:00:00+01:00",
        authorDate: "2026-01-01T10:00:00+01:00",
      },
    ]);

    const plan = interleave([collectChain(repoAlpha, "alpha")]);
    const output = replay(plan, { alpha: repoAlpha }, { alpha: "alpha/" });

    expect(existsSync(join(output, "alpha", "a.txt"))).toBe(true);
  });

  test("same inputs produce identical commit hashes", () => {
    const makeRepos = () => {
      const alpha = createGitRepo([
        {
          message: "one",
          committerDate: "2026-01-01T10:00:00+01:00",
          authorDate: "2026-01-01T10:00:00+01:00",
        },
      ]);
      const beta = createGitRepo([
        {
          message: "beta one",
          committerDate: "2026-01-01T11:00:00+01:00",
          authorDate: "2026-01-01T11:00:00+01:00",
        },
      ]);
      return { alpha, beta };
    };

    const first = makeRepos();
    const second = makeRepos();
    const planA = interleave([
      collectChain(first.alpha, "alpha"),
      collectChain(first.beta, "beta"),
    ]);
    const planB = interleave([
      collectChain(second.alpha, "alpha"),
      collectChain(second.beta, "beta"),
    ]);

    const outputA = replay(
      planA,
      { alpha: first.alpha, beta: first.beta },
      { alpha: "alpha/", beta: "beta/" },
    );
    const outputB = replay(
      planB,
      { alpha: second.alpha, beta: second.beta },
      { alpha: "alpha/", beta: "beta/" },
    );

    expect(git(outputA, "rev-parse HEAD")).toBe(git(outputB, "rev-parse HEAD"));
  });

  test("author and committer metadata copied verbatim into new commits", () => {
    const repoAlpha = createGitRepo([
      {
        message: "authored by alice, committed by bob",
        authorName: "Alice",
        authorEmail: "alice@example.com",
        authorDate: "2026-02-03T04:05:06+01:00",
        committerName: "Bob",
        committerEmail: "bob@example.com",
        committerDate: "2026-02-03T05:06:07+01:00",
      },
    ]);

    const plan = interleave([collectChain(repoAlpha, "alpha")]);
    const output = replay(plan, { alpha: repoAlpha }, { alpha: "alpha/" });

    expect(git(output, "log --format='%an|%ae|%cn|%ce'").trim()).toBe(
      "Alice|alice@example.com|Bob|bob@example.com",
    );
    expect(git(output, "log --format=%at").trim()).toBe(
      String(Math.floor(Date.parse("2026-02-03T04:05:06+01:00") / 1000)),
    );
    expect(git(output, "log --format=%ct").trim()).toBe(
      String(Math.floor(Date.parse("2026-02-03T05:06:07+01:00") / 1000)),
    );
  });
});
