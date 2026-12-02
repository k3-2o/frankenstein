import { execSync } from "node:child_process";
import type { CommitChain, PlannedCommit } from "./model.ts";

interface RawCommit {
  hash: string;
  tree: string;
  parents: string[];
  authorName: string;
  authorEmail: string;
  authorTimestamp: number;
  committerName: string;
  committerEmail: string;
  committerTimestamp: number;
  message: string;
}

const recordSeparator = "\x1e";
const logFormat = [
  "%x1e%H",
  "%T",
  "%P",
  "%an",
  "%ae",
  "%at",
  "%cn",
  "%ce",
  "%ct",
  "%B",
].join("%x1f");

function readChain(repoPath: string, repoName: string): RawCommit[] {
  let output: string;
  try {
    output = execSync(
      `git log --reverse --format=${shellQuote(logFormat)} main`,
      {
        cwd: repoPath,
        encoding: "utf8",
        maxBuffer: 1024 * 1024 * 64,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
  } catch {
    throw new Error(
      `repo '${repoName}' (${repoPath}) has no 'main' branch or is not a git repository`,
    );
  }

  return output
    .split(recordSeparator)
    .filter((record) => record.trim().length > 0)
    .map(parseRawCommit);
}

function parseRawCommit(record: string): RawCommit {
  const unitSeparator = "\x1f";
  const [
    hash,
    tree,
    parents,
    authorName,
    authorEmail,
    authorTimestamp,
    committerName,
    committerEmail,
    committerTimestamp,
    message,
  ] = record.trim().split(unitSeparator);

  return {
    hash,
    tree,
    parents: parents.length > 0 ? parents.split(" ") : [],
    authorName,
    authorEmail,
    authorTimestamp: Number(authorTimestamp),
    committerName,
    committerEmail,
    committerTimestamp: Number(committerTimestamp),
    message: message.trimEnd(),
  };
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

export function collectChain(repoPath: string, repoName?: string): CommitChain {
  const name = repoName ?? repoPath;
  const rawCommits = readChain(repoPath, name);

  if (rawCommits.length === 0) {
    throw new Error(`repo '${repoPath}' has no commits on main`);
  }

  if (rawCommits.some((commit) => commit.parents.length > 1)) {
    throw new Error(
      `repo '${repoPath}' has merge commits on main; v1 requires linear chains`,
    );
  }

  const commits: PlannedCommit[] = rawCommits.map((commit, position) => ({
    repoName: name,
    position,
    prefix: `${name}/`,
    originalHash: commit.hash,
    treeHash: commit.tree,
    parentHash: commit.parents[0] ?? null,
    authorName: commit.authorName,
    authorEmail: commit.authorEmail,
    authorTimestamp: commit.authorTimestamp,
    committerName: commit.committerName,
    committerEmail: commit.committerEmail,
    committerTimestamp: commit.committerTimestamp,
    message: commit.message,
  }));

  return { repoName: name, commits };
}
