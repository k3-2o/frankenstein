# Frankenstein

Merge several Git repos into one monorepo, interleaving their main histories by commit time.

## How it works

Using `git merge` or `git subtree` shows the seams: merge commits, parallel strands and six roots.

Frankenstein instead rebuilds history: it sorts every commit from every repo by the moment it happened, then builds one chain in that order.

```text
app-docs:  initial        Jan 12
app-web:   feature        Jan 20
app-api:   initial        Feb  3
app-api:   auth           Feb  9
app-docs:  initial        Feb 10
app-web:   feature        Feb 15
```

`git log` becomes one timeline. Each project lives in its own folder. Authors, dates, and messages survive; commit IDs do not.

The tool verifies its output: every project folder must be byte-identical to its source's final state, and every commit must change exactly one project's subtree.

A merge writes `frankenstein.manifest.json` at the repo root as receipt.

Intermediate states are reconstructed, not real.

## Usage

Requires [Bun](https://bun.sh) (newer Node versions can likely run it too, that's untested.)

Get it and run it:

```bash
git clone https://github.com/k3-2o/frankenstein
cd frankenstein && bun link

frankenstein merge ~/code/app-web ~/code/app-api -o ~/code/monorepo
```

`bun link` puts a `frankenstein` shim in `~/.bun/bin`, pointing at the clone.

`bunx frankenstein` downloads and caches, `bun add -g frankenstein` for permanent install.

`plan` shows the timeline you are about to create, `merge` builds and verifies it, `verify` re-checks it later.

### Commands

```bash
frankenstein plan   <repos...>
frankenstein merge  <repos...> -o <dir> [--root <dir>] [--as name=path]
frankenstein verify <monorepo-dir>
```

| Flag             | Effect                                         | Default                |
| ---------------- | ---------------------------------------------- | ---------------------- |
| `-o <dir>`       | where the monorepo lands                       | temp dir, path printed |
| `--root <dir>`   | nest project dirs under `<dir>/`               | projects at root       |
| `--as name=path` | repo at `path` lands in folder `name/` instead | repo's own name        |

Only each repo's `main` is read. Sources are never written to.

## License

[MIT](LICENSE)
