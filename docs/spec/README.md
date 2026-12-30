# bloodmq specification

bloodmq is a Redis-backed job queue library for Blood. It stores jobs in the
same Redis format as BullMQ v6, so BullMQ producers, workers and dashboards can
share a queue with bloodmq programs.

| File | Contents |
|---|---|
| [design.md](design.md) | Architecture, decisions and limits |
| [requirements.md](requirements.md) | Numbered, testable requirements |
| [verification.md](verification.md) | How each requirement is proven |

## How this spec is used

1. Every behaviour is a numbered requirement, such as `ADD-01`.
2. A test names the requirements it proves at the start of its title:
   `test "ADD-01 ..."`.
3. `node tools/trace.mjs` lists each requirement with its tests. It fails when a
   requirement marked `done` has no test, or when a test names an unknown one.
4. A behaviour change starts in `requirements.md`, then in a failing test, then
   in the code.

The status of a requirement is `done` (implemented and tested), or `planned`.
Nothing is `done` because the code exists; it needs a passing test.
