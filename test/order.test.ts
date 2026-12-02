import { describe, expect, test } from "bun:test";
import { interleave } from "../src/order.ts";
import type { CommitChain } from "../src/model.ts";

function chainOf(repoName: string, timestampsInSeconds: number[]): CommitChain {
  return {
    repoName,
    commits: timestampsInSeconds.map((timestamp, position) => ({
      repoName,
      position,
      prefix: `${repoName}/`,
      originalHash: `${repoName}-${position}`,
      treeHash: `tree-${repoName}-${position}`,
      parentHash: position === 0 ? null : `${repoName}-${position - 1}`,
      authorName: "K2",
      authorEmail: "k2@example.com",
      authorTimestamp: timestamp,
      committerName: "K2",
      committerEmail: "k2@example.com",
      committerTimestamp: timestamp,
      message: `${repoName} commit ${position}`,
    })),
  };
}

describe("interleave", () => {
  test("two chains with disjoint timestamps interleave strictly by time", () => {
    const plan = interleave([
      chainOf("alpha", [100, 300, 500]),
      chainOf("beta", [200, 400]),
    ]);

    expect(plan.map((commit) => commit.originalHash)).toEqual([
      "alpha-0",
      "beta-0",
      "alpha-1",
      "beta-1",
      "alpha-2",
    ]);
  });

  test("six chains with interleaved timestamps merge into one global order", () => {
    const plan = interleave([
      chainOf("a", [10, 70]),
      chainOf("b", [20, 80]),
      chainOf("c", [30, 90]),
      chainOf("d", [40]),
      chainOf("e", [50]),
      chainOf("f", [60]),
    ]);

    expect(plan.map((commit) => commit.originalHash)).toEqual([
      "a-0",
      "b-0",
      "c-0",
      "d-0",
      "e-0",
      "f-0",
      "a-1",
      "b-1",
      "c-1",
    ]);
  });

  test("timestamp tie across two repos breaks by repo name", () => {
    const plan = interleave([
      chainOf("zeta", [100, 300]),
      chainOf("alpha", [100, 200]),
    ]);

    expect(plan.map((commit) => commit.originalHash)).toEqual([
      "alpha-0",
      "zeta-0",
      "alpha-1",
      "zeta-1",
    ]);
  });

  test("timestamp tie within one chain keeps parent before child", () => {
    const plan = interleave([chainOf("alpha", [100, 100])]);

    expect(plan.map((commit) => commit.position)).toEqual([0, 1]);
  });

  test("single chain passes through unchanged", () => {
    const plan = interleave([chainOf("alpha", [100, 500, 900])]);

    expect(plan.map((commit) => commit.originalHash)).toEqual([
      "alpha-0",
      "alpha-1",
      "alpha-2",
    ]);
  });

  test("non-monotonic chain fails loudly naming repo and commit", () => {
    const bad = chainOf("alpha", [100, 300]);
    bad.commits[1].committerTimestamp = 50;

    expect(() => interleave([bad])).toThrow(/alpha.*alpha-1/);
  });

  test("empty chain fails loudly", () => {
    expect(() => interleave([chainOf("alpha", [])])).toThrow(/alpha/);
  });
});
