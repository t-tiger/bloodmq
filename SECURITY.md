# Security

## Report a problem

Please do not open a public issue. Use
[Report a vulnerability](https://github.com/t-tiger/bloodmq/security/advisories/new) on GitHub, and say
how to see the problem and what someone could do with it.

Only the latest version gets fixes.

## What to know

- Blood's TLS has had no audit. Do not rely on `rediss://` to protect data in transit.
- Whoever can reach Redis can read and change every job. Protect it with a password and a network that
  only your programs can use.
- The dashboard asks your `Gate` about every request, and has no default. The standalone dashboard and
  the demo do not know who is asking, and listen on 127.0.0.1 only.
- Payload fields with names such as `password` are hidden in the dashboard, but they are in Redis as they
  are. Better not to put secrets into a job.
