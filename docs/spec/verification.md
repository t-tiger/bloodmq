# Verification

Correctness is judged from outside: what Redis holds, what a peer sees, and what
a user of the public API gets.

| Level | Runs | Proves |
|---|---|---|
| Unit | Blood tests, no I/O | Codecs, option checks, backoff, cron |
| Conformance | The same scenarios on `bloodmq.sim` and on real Redis | Queue behaviour, and that the stores agree |
| Virtual time | Blood tests on `bloodmq.sim` with a simulated clock | Delays, retries, schedules, timeouts |
| Interop | Real BullMQ against bloodmq on real Redis, both directions | Wire compatibility |
| Fault | A worker process killed, cut off or paused at chosen points | Delivery guarantee |
| Browser | The dashboard in a real browser | Dashboard behaviour |
| Install | New projects with the `package.blood` from the docs, and the examples in them | That other projects can use the packages |

## Rules

- A test fails for the right reason before the code that makes it pass exists,
  or is checked by breaking the code on purpose.
- Tests against Redis use their own server on port 26379 and refuse to run
  against another port. They never flush a server they did not start.
- Tests do not sleep to wait for a result. They wait for a condition with a
  deadline, or use virtual time.
- Expected values in interop tests come from the peer, not from a constant.
- A wrong result must be able to fail the test. `node tools/mutate.mjs` breaks the
  code in chosen places, on copies, and fails if the tests still pass. It first
  runs the same tests without a breakage, because a test that always fails would
  prove nothing.

## Commands

| Command | Does |
|---|---|
| `node tools/test.mjs [TEXT...]` | Everything: generated files, types, docs, example builds, all tests, browser checks, installation |
| `node tools/test.mjs --no-install` | The same without the installation, which takes the longest |
| `node tools/test.mjs --part=real` | Only the tests that use real time: Redis, faults, browser. `--part=virtual` runs the rest |
| `node tools/ui-test.mjs [TEXT...]` | Only the browser checks |
| `node tools/install-test.mjs` | Only the installation into other projects |
| `node tools/check-docs.mjs` | Only the examples, links and pictures in the docs |
| `node tools/mutate.mjs [TEXT...]` | Breaks the code on purpose |
| `node tools/trace.mjs` | Lists the tests of each requirement |

They need Blood 0.0.28, Node, `redis-server` and `redis-cli`. Run `npm ci` in
`interop/` once for the reference implementation. The browser checks use a
headless Chrome: the one of Playwright, or the one that `CHROME` names. The
PostgreSQL test needs Docker, and is left out with a message where there is none.

`tools/gen-conformance.mjs` writes one test for each store from every public
function in `tests/*_scenarios.blood`. Run it after changing a scenario.
