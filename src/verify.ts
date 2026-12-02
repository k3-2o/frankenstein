import { execSync } from "node:child_process";
import type { PlannedCommit } from "./model.ts";

const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

export interface Manifest {
  plan: PlannedCommit[];
}

export function buildManifest(plan: PlannedCommit[]): Manifest {
  return { plan };
}

function gitIn(monorepoPath: string): (command: string) => string {
  return (command: string): string =>
    execSync(`git ${command}`, {
      cwd: monorepoPath,
      encoding: "utf8",
      maxBuffer: 1024 * 1024 * 64,
    });
}

function actualTipTree(git: ReturnType<typeof gitIn>, prefix: string): string {
  return git(`rev-parse HEAD:${prefix}`).trim();
}

function expectedTipTree(manifest: Manifest, repoName: string): string {
  const commits = manifest.plan.filter(
    (commit) => commit.repoName === repoName,
  );
  const lastCommit = commits.at(-1);
  if (lastCommit === undefined) {
    throw new Error(`manifest has no commits for repo '${repoName}'`);
  }
  return lastCommit.treeHash;
}

function prefixFor(manifest: Manifest, repoName: string): string {
  const commit = manifest.plan.find((entry) => entry.repoName === repoName);
  if (commit === undefined) {
    throw new Error(`manifest has no commits for repo '${repoName}'`);
  }
  return commit.prefix ?? `${repoName}/`;
}

function verifyFinalTrees(
  manifest: Manifest,
  git: ReturnType<typeof gitIn>,
): void {
  const repoNames = [
    ...new Set(manifest.plan.map((commit) => commit.repoName)),
  ];

  for (const repoName of repoNames) {
    const expected = expectedTipTree(manifest, repoName);
    const actual = actualTipTree(git, prefixFor(manifest, repoName));

    if (expected !== actual) {
      throw new Error(
        `project '${repoName}' final tree mismatch: monorepo has ${actual}, expected ${expected}`,
      );
    }
  }
}

function verifyCommitOrder(
  manifest: Manifest,
  git: ReturnType<typeof gitIn>,
): void {
  const actualHashes = git(`log --format=%H`).trim().split("\n").reverse();

  if (actualHashes.length !== manifest.plan.length) {
    throw new Error(
      `commit count mismatch: monorepo has ${actualHashes.length}, manifest has ${manifest.plan.length}`,
    );
  }

  for (let index = 0; index < manifest.plan.length; index += 1) {
    const expected = manifest.plan[index];
    const commitHash = actualHashes[index];
    const changedSubtree = changedTopLevelSubtree(git, commitHash, index);
    const expectedTopLevel = prefixFor(manifest, expected.repoName).split(
      "/",
    )[0];

    if (changedSubtree !== expectedTopLevel) {
      throw new Error(
        `commit order mismatch at position ${index}: expected a change under '${expectedTopLevel}', found '${changedSubtree ?? "none"}'`,
      );
    }
  }
}

function changedTopLevelSubtree(
  git: ReturnType<typeof gitIn>,
  commitHash: string,
  position: number,
): string | null {
  const current = topLevelTrees(git, commitHash);
  if (position === 0) {
    const nonEmpty = [...current.keys()].filter(
      (name) => current.get(name) !== EMPTY_TREE,
    );
    return nonEmpty.length === 1 ? nonEmpty[0] : null;
  }

  const parent = topLevelTrees(git, `${commitHash}^`);
  const changed = [...current.entries()].filter(
    ([name, hash]) => parent.get(name) !== hash,
  );

  if (changed.length !== 1) return null;
  return changed[0][0];
}

function topLevelTrees(
  git: ReturnType<typeof gitIn>,
  treeish: string,
): Map<string, string> {
  const output = git(`ls-tree ${treeish}`).trim();
  const entries = new Map<string, string>();
  for (const line of output.split("\n").filter((line) => line.length > 0)) {
    const [metadata, name] = line.split("\t");
    const hash = metadata.split(/\s+/)[2];
    entries.set(name, hash);
  }
  return entries;
}

export function verify(manifest: Manifest, monorepoPath: string): void {
  const git = gitIn(monorepoPath);
  verifyFinalTrees(manifest, git);
  verifyCommitOrder(manifest, git);
}
