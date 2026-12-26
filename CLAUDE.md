# House rules

- **Every query goes through `src/db.js`.** Nothing else mentions the database binding.
  The handle binds the tenant as `?1` and refuses a statement that does not pin
  `tenant_id = ?1`, or that has an `OR` outside brackets in its WHERE.
  `tests/tenancy.test.mjs` holds all of it.
- **Every write is recorded in `events` before it happens**, as `started`, and closed as
  `done` or `refused`. The actor comes from the session or token, never from a request body.
- **The card log is append only.** No code updates or deletes a line.
- **A test that cannot fail is worse than none.** Break the rule on purpose and watch the
  test go red.
- No em or en dashes in code, comments, docs or commits. American spelling.
- `main` takes pull requests. Nothing is deployed, and no Worker or D1 created, without
  the owner's approval.
