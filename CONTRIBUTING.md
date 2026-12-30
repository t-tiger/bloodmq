# Contributing

Thank you for helping. For a larger change, please open an issue first, so that we can agree on what it
should do.

## Set up

You need:

- Blood 0.0.26. `asdf install` reads `.tool-versions`, and `blood toolchain install 0.0.26` works too.
- Node.js 24, for the tools and for BullMQ, which the tests compare with
- `redis-server` and `redis-cli`
- Google Chrome or Chromium, for the dashboard's checks. Set `CHROME` if it is in an unusual place.
- Docker, for the PostgreSQL test. Without it, that test is left out, and the run says so.

```sh
npm ci --prefix interop
node tools/test.mjs
```

The tests start their own servers on ports from 26379 on, and stop them. They do not touch a Redis on
6379.

## Make a change

1. **Say it in the specification.** Behaviour has a numbered line in
   [requirements.md](docs/spec/requirements.md).
2. **Write a test that fails.** Its title begins with that number: `test "RUN-02 …"`. A scenario in
   `tests/*_scenarios.blood` runs both on Redis and in memory. Run `node tools/gen-conformance.mjs`
   after adding one.
3. **Make it pass,** and run everything: `node tools/test.mjs`.
4. **Update the guide** in `docs/`, and `CHANGELOG.md` if users will notice.

| Command | |
|---|---|
| `node tools/test.mjs RUN-02` | Only the tests whose name contains this |
| `blood check` | Types, in a second or two |
| `node tools/ui-test.mjs` | Only the dashboard |
| `node tools/mutate.mjs` | Breaks the code on purpose, to see whether the tests notice |

[verification.md](docs/spec/verification.md) says what each kind of test proves.

## Where things are

| | |
|---|---|
| `core/` | Queue, worker, flows, schedules |
| `redis/`, `sim/` | The two stores |
| `ui/` | The dashboard. The page itself is in `ui/web/`: run `node tools/gen-assets.mjs` after a change. |
| `outbox/` | Jobs in SQL transactions |
| `examples/` | Programs. The code in the docs comes from here, and `node tools/check-docs.mjs` compares them. |
| `interop/` | The reference BullMQ, for tests only |

Files that end in `_gen.blood`, `tests/redis_tests.blood`, `tests/sim_tests.blood` and `ui/assets.blood`
are generated. The diagrams come from `tools/gen-images.mjs`, and the pictures of the dashboard from
`tools/screenshots.mjs`.

## Rules for the code

- Write code, comments and docs in English.
- Do not edit a BullMQ script. `core/scripts_gen.blood` holds them as they are published.
- Do not copy anything from Sidekiq. Its license does not allow that here.
- Do not put job data into logs, events or errors.

By contributing, you agree that your work is under the [MIT license](LICENSE).

## Release

1. Set `version` in every `package.blood`, and the tag in the docs.
2. Move the lines under "Unreleased" in `CHANGELOG.md` to the new version.
3. Run `node tools/test.mjs` and `node tools/mutate.mjs`.
4. Tag the commit: `git tag v0.1.0 && git push --tags`. Blood has no registry, so the tag is the release.
