# git-forecast

**A weather forecast for merge conflicts.** See which branches will collide before you merge them.

![Forecast for seven branches: a thunderstorm for one that conflicts with main, rain for three that conflict with each other, sun for the rest.](docs/demo.png)

```sh
npx github:afortunadofu-bot/git-forecast
```

Install it with `npm i -g github:afortunadofu-bot/git-forecast` and it becomes a git command: `git forecast`.

[繁體中文](README.zh-TW.md)

## Why

Git tells you about a conflict once you are already in it. That was fine with one branch at a time. With five coding agents in five worktrees, or a team before a release, you want to know earlier: who is about to collide, over which file, and what can safely land right now.

git-forecast merges every branch with your main branch and with every other branch, in a temp directory, and reports what happened. Uncommitted changes in your worktrees count too, new files included.

## Reading the sky

| Weather | It means |
| --- | --- |
| Sunny | Merges cleanly, and nobody else touches its files |
| Partly cloudy | Merges cleanly, but shares files with another branch |
| Rain | Will conflict with another branch once one of them lands |
| Thunderstorm | Conflicts with main right now |

**Storm centres** are the files behind most of the conflicts. **Clear window** is a set of branches that go in together without a conflict. It was really merged, one after another, not guessed.

## It does not touch your repo

Nothing is checked out, no refs move, and your index stays as it is. Every object git creates goes to a temp directory that is deleted afterwards. The tests hash everything in `.git` before and after to keep it that way.

## Options

```
--base <branch>   forecast merges into this branch (default: main, master, ...)
--max <n>         most branches to include, 1-20 (default 12)
--since <days>    ignore branches older than this (default 30)
--remotes         include remote-tracking branches
--committed       ignore uncommitted changes
--short           one line per branch
--json            everything, as JSON
--check           exit with code 1 if anything conflicts
```

Ask an agent to run `git forecast --json` before it starts on a file, or put `git forecast --check` in a pre-push hook.

## Limits

- It sees conflicts git sees. Two branches can merge cleanly and still break each other's code.
- It does not fetch. Run `git fetch` first for fresh weather.
- If you use Git LFS, its filter may cache changed files under `.git/lfs`.
- Needs git 2.40+ and Node 20+.

## License

MIT
