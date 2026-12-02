import type { CommitChain, PlannedCommit } from "./model.ts";

interface SourceRepository {
  name: string;
  path: string;
  prefix: string;
}

interface CliArguments {
  command: string;
  paths: string[];
  outputDir: string | null;
  root: string | null;
  overrides: Map<string, string>;
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function parseArguments(argv: string[]): CliArguments {
  const [command, ...rest] = argv;
  const paths: string[] = [];
  const overrides = new Map<string, string>();
  let outputDir: string | null = null;
  let root: string | null = null;

  for (let index = 0; index < rest.length; index += 1) {
    const argument = rest[index];
    if (argument === "-o") {
      outputDir = rest[index + 1];
      index += 1;
    } else if (argument === "--root") {
      root = rest[index + 1];
      index += 1;
    } else if (argument === "--as") {
      const [name, path] = rest[index + 1].split("=");
      overrides.set(name, path);
      index += 1;
    } else if (argument === "--manifest" || argument === "--layout") {
      fail(`unknown flag '${argument}'; see README`);
    } else {
      paths.push(argument);
    }
  }

  return {
    command: command ?? "",
    paths,
    outputDir,
    root,
    overrides,
  };
}

function repositoryName(path: string): string {
  const lastSegment = path
    .split("/")
    .filter((part) => part.length > 0)
    .at(-1);
  if (lastSegment === undefined) {
    throw new Error(`cannot derive repository name from path '${path}'`);
  }
  return lastSegment.replace(/\.git$/, "");
}

function resolveSources(arguments_: CliArguments): SourceRepository[] {
  const sources: SourceRepository[] = [];
  const seen = new Map<string, string>();

  for (const path of arguments_.paths) {
    const name = repositoryName(path);
    const duplicate = seen.get(name);
    if (duplicate !== undefined) {
      fail(
        `two source repos resolve to the same folder name '${name}': '${duplicate}' and '${path}'; use --as to rename one`,
      );
    }
    seen.set(name, path);
    const override = [...arguments_.overrides.entries()].find(
      ([, overridePath]) => overridePath === path,
    );
    const rootSegment = arguments_.root === null ? "" : `${arguments_.root}/`;
    const prefix = override ? `${override[0]}/` : `${rootSegment}${name}/`;
    sources.push({ name: override?.[0] ?? name, path, prefix });
  }

  return sources;
}

function prefixFor(sources: SourceRepository[], name: string): string {
  const source = sources.find((entry) => entry.name === name);
  if (source === undefined) {
    throw new Error(`no source repository named '${name}'`);
  }
  return source.prefix;
}

function tipHashFor(plan: PlannedCommit[], name: string): string {
  const lastCommit = plan.filter((commit) => commit.repoName === name).at(-1);
  if (lastCommit === undefined) {
    throw new Error(`plan has no commits for repo '${name}'`);
  }
  return lastCommit.originalHash;
}

async function planCommand(sources: SourceRepository[]): Promise<void> {
  const { collectChain } = await import("./collect.ts");
  const { interleave } = await import("./order.ts");

  const chains: CommitChain[] = sources.map(({ name, path }) =>
    collectChain(path, name),
  );
  const plan: PlannedCommit[] = interleave(chains);

  for (const commit of plan) {
    console.log(`${commit.repoName}  ${commit.message}`);
  }
}

async function mergeCommand(
  arguments_: CliArguments,
  sources: SourceRepository[],
): Promise<void> {
  const { collectChain } = await import("./collect.ts");
  const { interleave } = await import("./order.ts");
  const { replay } = await import("./replay.ts");
  const { buildManifest, verify } = await import("./verify.ts");
  const { writeFileSync } = await import("node:fs");

  const chains: CommitChain[] = sources.map(({ name, path }) =>
    collectChain(path, name),
  );
  const plan: PlannedCommit[] = interleave(chains).map((commit, position) => ({
    ...commit,
    prefix: prefixFor(sources, commit.repoName),
    position,
  }));
  const sourceRepos: Record<string, string> = Object.fromEntries(
    sources.map(({ name, path }) => [name, path]),
  );
  const prefixes: Record<string, string> = Object.fromEntries(
    sources.map(({ name, prefix }) => [name, prefix]),
  );

  const monorepoPath = replay(plan, sourceRepos, prefixes);
  verify(buildManifest(plan), monorepoPath);

  const manifestPath = join(
    arguments_.outputDir ?? monorepoPath,
    "frankenstein.manifest.json",
  );

  if (arguments_.outputDir !== null) {
    exec(`mv ${quote(monorepoPath)} ${quote(arguments_.outputDir)}`);
  }

  const manifest = {
    sources: sources.map(({ name, path, prefix }) => ({
      name,
      path,
      prefix,
      tipHash: tipHashFor(plan, name),
    })),
    plan: plan.map(
      ({ repoName, position, prefix, originalHash, treeHash, message }) => ({
        repoName,
        position,
        prefix,
        originalHash,
        treeHash,
        message,
      }),
    ),
  };
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", {
    mode: 0o444,
  });

  if (arguments_.outputDir !== null) {
    console.log(`monorepo written to ${arguments_.outputDir} and verified`);
  } else {
    console.log(monorepoPath);
  }
  console.log(`manifest written to ${manifestPath}`);
}

async function verifyCommand(arguments_: CliArguments): Promise<void> {
  const { readFileSync } = await import("node:fs");
  const { buildManifest, verify } = await import("./verify.ts");

  const manifestPath = join(arguments_.paths[0], "frankenstein.manifest.json");
  let manifestFile: string;
  try {
    manifestFile = readFileSync(manifestPath, "utf8");
  } catch {
    fail(`no manifest at ${manifestPath}`);
  }
  const manifest = JSON.parse(manifestFile);
  verify(buildManifest(manifest.plan), arguments_.paths[0]);
  console.log("verified");
}

function quote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

function exec(command: string): void {
  require("node:child_process").execSync(command);
}

async function main(): Promise<void> {
  const commandLine = process.argv.slice(2);
  const arguments_ = parseArguments(commandLine);

  if (arguments_.command === "verify") {
    await verifyCommand(arguments_);
    return;
  }

  if (arguments_.paths.length === 0) {
    fail("no source repositories given");
  }

  const sources = resolveSources(arguments_);

  if (arguments_.command === "plan") {
    await planCommand(sources);
    return;
  }
  if (arguments_.command === "merge") {
    await mergeCommand(arguments_, sources);
    return;
  }
  fail(
    `unknown command '${arguments_.command}'; expected plan, merge, or verify`,
  );
}

import { join } from "node:path";

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
