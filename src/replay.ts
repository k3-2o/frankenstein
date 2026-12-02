import { execSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PlannedCommit } from "./model.ts";

export function quote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

interface GitRunner {
  (
    command: string,
    extraEnvironment?: Record<string, string>,
    stdin?: string,
  ): string;
}

function gitIn(repoPath: string): GitRunner {
  return (
    command: string,
    extraEnvironment: Record<string, string> = {},
    stdin?: string,
  ): string =>
    execSync(`git ${command}`, {
      cwd: repoPath,
      encoding: "utf8",
      maxBuffer: 1024 * 1024 * 64,
      env: { ...process.env, ...extraEnvironment },
      input: stdin,
    });
}

function commitEnvironment(commit: PlannedCommit): Record<string, string> {
  return {
    GIT_AUTHOR_NAME: commit.authorName,
    GIT_AUTHOR_EMAIL: commit.authorEmail,
    GIT_AUTHOR_DATE: `${commit.authorTimestamp} +0000`,
    GIT_COMMITTER_NAME: commit.committerName,
    GIT_COMMITTER_EMAIL: commit.committerEmail,
    GIT_COMMITTER_DATE: `${commit.committerTimestamp} +0000`,
  };
}

interface TreeEntry {
  mode: string;
  type: string;
  hash: string;
  name: string;
}

function listTreeEntries(git: GitRunner, treeHash: string): TreeEntry[] {
  const output = git(`ls-tree ${treeHash}`);
  return output
    .trim()
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => {
      const [metadata, name] = line.split("\t");
      const [mode, type, hash] = metadata.split(/\s+/);
      return { mode, type, hash, name };
    });
}

function buildTree(git: GitRunner, entries: TreeEntry[]): string {
  if (entries.length === 0) {
    return "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
  }
  const input = entries
    .map((entry) => `${entry.mode} ${entry.type} ${entry.hash}\t${entry.name}`)
    .join("\n");
  return git(`mktree`, {}, input).trim();
}

function rootEntriesFor(
  outputPath: string,
  prefixes: string[],
): Map<string, TreeEntry> {
  const git = gitIn(outputPath);
  const entries = new Map<string, TreeEntry>();
  for (const prefix of prefixes) {
    const [topLevel] = prefix.split("/");
    entries.set(topLevel, {
      mode: "040000",
      type: "tree",
      hash: "",
      name: topLevel,
    });
  }
  return entries;
}

function withSubtreeAt(
  git: GitRunner,
  currentTree: string | null,
  prefix: string,
  sourceTree: string,
): string {
  const pathSegments = prefix
    .split("/")
    .filter((segment) => segment.length > 0);
  const leafName = pathSegments.at(-1);
  if (leafName === undefined) {
    throw new Error(`cannot derive tree name from prefix '${prefix}'`);
  }
  if (currentTree === null) {
    return buildNestedTree(
      git,
      pathSegments.slice(0, -1),
      leafName,
      sourceTree,
    );
  }
  return buildNestedTree(
    git,
    pathSegments.slice(0, -1),
    leafName,
    sourceTree,
    currentTree,
  );
}

function buildNestedTree(
  git: GitRunner,
  parentSegments: string[],
  leafName: string,
  sourceTree: string,
  currentTree?: string,
): string {
  if (parentSegments.length === 0) {
    const entries =
      currentTree === undefined ? [] : listTreeEntries(git, currentTree);
    const others = entries.filter((entry) => entry.name !== leafName);
    return buildTree(git, [
      ...others,
      { mode: "040000", type: "tree", hash: sourceTree, name: leafName },
    ]);
  }

  const parentName = parentSegments[0];
  const entries =
    currentTree === undefined ? [] : listTreeEntries(git, currentTree);
  const others = entries.filter((entry) => entry.name !== parentName);
  const existing = entries.find((entry) => entry.name === parentName);
  const nestedParentTree = existing?.hash ?? buildTree(git, []);

  const updatedParent = buildNestedTree(
    git,
    parentSegments.slice(1),
    leafName,
    sourceTree,
    nestedParentTree,
  );
  return buildTree(git, [
    ...others,
    { mode: "040000", type: "tree", hash: updatedParent, name: parentName },
  ]);
}

function registerSourceObjects(
  target: GitRunner,
  sourceRepos: Record<string, string>,
): void {
  const targetGitDir = target(
    `rev-parse --path-format=absolute --git-dir`,
  ).trim();
  const alternatesPath = join(targetGitDir, "objects", "info", "alternates");
  const sourceObjectDirs = Object.values(sourceRepos).map((sourcePath) =>
    execSync(
      `git -C ${quote(sourcePath)} rev-parse --path-format=absolute --git-path objects`,
      {
        encoding: "utf8",
      },
    ).trim(),
  );
  writeFileSync(alternatesPath, sourceObjectDirs.join("\n") + "\n");
}

export function replay(
  plan: PlannedCommit[],
  sourceRepos: Record<string, string>,
  prefixes: Record<string, string>,
): string {
  const outputPath = mkdtempSync(join(tmpdir(), "frankenstein-repo-"));
  const target = gitIn(outputPath);
  target(`init -b main`);
  registerSourceObjects(target, sourceRepos);

  let parentHash: string | null = null;
  let currentTree: string | null = null;

  for (const commit of plan) {
    const sourcePath = sourceRepos[commit.repoName];
    if (sourcePath === undefined) {
      throw new Error(
        `plan references repo '${commit.repoName}' with no source path`,
      );
    }

    const source = gitIn(sourcePath);
    const prefix = prefixes[commit.repoName];
    if (prefix === undefined) {
      throw new Error(
        `plan references repo '${commit.repoName}' with no prefix`,
      );
    }
    const sourceTree = source(`rev-parse ${commit.originalHash}^{tree}`).trim();

    currentTree = withSubtreeAt(target, currentTree, prefix, sourceTree);

    const parents = parentHash === null ? "" : ` -p ${parentHash}`;
    const newHash: string = target(
      `commit-tree ${currentTree}${parents} -m ${quote(commit.message)}`,
      commitEnvironment(commit),
    ).trim();
    parentHash = newHash;
  }

  if (parentHash === null) {
    throw new Error("plan has no commits to replay");
  }

  target(`update-ref refs/heads/main ${parentHash}`);
  target(`checkout -f main`);
  return outputPath;
}
