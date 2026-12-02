import { describe, expect, test } from "bun:test";
import { execSync } from "node:child_process";
import { createGitRepo } from "./fixture.ts";
import { collectChain } from "../src/collect.ts";

describe("collectChain", () => {
  test("collects hash, tree, metadata, and parent for each commit", () => {
    const repoPath = createGitRepo([
      {
        message: "first",
        authorDate: "2026-01-01T10:00:00+01:00",
        committerDate: "2026-01-01T10:00:00+01:00",
      },
      {
        message: "second",
        files: { "file.txt": "changed" },
        authorDate: "2026-01-01T11:00:00+01:00",
      },
    ]);

    const chain = collectChain(repoPath);

    expect(chain.repoName).toBe(repoPath);
    expect(chain.commits).toHaveLength(2);
    expect(chain.commits[0].message).toBe("first");
    expect(chain.commits[0].parentHash).toBeNull();
    expect(chain.commits[1].message).toBe("second");
    expect(chain.commits[1].parentHash).toBe(chain.commits[0].originalHash);
    expect(chain.commits[0].originalHash).toMatch(/^[0-9a-f]{40}$/);
    expect(chain.commits[0].treeHash).toMatch(/^[0-9a-f]{40}$/);
    expect(chain.commits[0].committerTimestamp).toBe(
      Date.parse("2026-01-01T10:00:00+01:00") / 1000,
    );
  });

  test("preserves author and committer metadata verbatim", () => {
    const repoPath = createGitRepo([
      {
        message: "first",
        authorName: "Alice",
        authorEmail: "alice@example.com",
        authorDate: "2026-02-03T04:05:06+01:00",
        committerName: "Bob",
        committerEmail: "bob@example.com",
        committerDate: "2026-02-03T05:06:07+01:00",
      },
    ]);

    const [commit] = collectChain(repoPath).commits;

    expect(commit.authorName).toBe("Alice");
    expect(commit.authorEmail).toBe("alice@example.com");
    expect(commit.authorTimestamp).toBe(
      Date.parse("2026-02-03T04:05:06+01:00") / 1000,
    );
    expect(commit.committerName).toBe("Bob");
    expect(commit.committerEmail).toBe("bob@example.com");
    expect(commit.committerTimestamp).toBe(
      Date.parse("2026-02-03T05:06:07+01:00") / 1000,
    );
  });

  test("missing ref fails loudly", () => {
    const repoPath = createGitRepo([{ message: "first" }]);
    execSync("git branch -m main other", { cwd: repoPath });

    expect(() => collectChain(repoPath)).toThrow(/main/);
  });

  test("merge commits fail loudly", () => {
    const repoPath = createGitRepo([
      { message: "first", files: { "a.txt": "a" } },
    ]);
    execSync("git checkout -b side", { cwd: repoPath });
    execSync("git commit --allow-empty -m 'side work'", { cwd: repoPath });
    execSync("git checkout main", { cwd: repoPath });
    execSync("git merge side --no-edit --no-ff", { cwd: repoPath });

    expect(() => collectChain(repoPath)).toThrow(/merge/);
  });
});
