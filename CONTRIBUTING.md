# Contributing to Homeplot

Bug reports, fixes and translations are welcome. Open work is listed in the [roadmap](ROADMAP.md).

## Set up

You need macOS, Python 3.9 or newer and Node.js 22.15 or newer (for the tests and model export only).

```sh
git clone https://github.com/nezirer/homeplot.git
cd homeplot
npm install
npm test
python3 serve.py --open
```

There is no build step: edit a file in `src/` and the page reloads. Restart the server after changing `serve.py`.

## Pull requests

1. For a larger change, open an issue first.
2. Work on a branch and keep each pull request to one topic.
3. Run `npm test` and say in the pull request what you checked by hand. The GitHub workflow is started manually.
4. Write code, comments and commit messages in English. The interface is in Turkish for now.
5. If you finish a roadmap item, update `ROADMAP.md` in the same commit. Keep the four READMEs in step.

[CLAUDE.md](CLAUDE.md) documents the code conventions and file map, [ARCHITECTURE.md](ARCHITECTURE.md) the design.

## Keep personal data out

Your own plans, notes, photos and renders do not belong in a commit. Use the sample flat or a made-up plan in tests and
screenshots. Only add textures and models whose license allows redistribution, and name the source.

Contributions are released under the [MIT license](LICENSE).
