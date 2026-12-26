# Install Matano Brain

You need:

- a Cloudflare account
- [Node](https://nodejs.org) 22.5 or later
- a way to sign in: a [Resend](https://resend.com) account for emailed links, or one of the
  [other ways](#other-ways-to-sign-in)

Run every command in the folder that holds this repo.

## 1. Make the database

```
npx wrangler login
```

```
npx wrangler d1 create brain
```

The second command prints a `database_id`. If it offers to add the database to your settings, say no: the next step
does that.

## 2. Fill in your settings

Copy the example:

```
cp wrangler.example.toml wrangler.toml
```

Open `wrangler.toml` and change:

| Setting | What to put |
| --- | --- |
| `database_id` | the id from step 1 |
| `FIRST_WORKSPACE` | a short id for your team, such as `acme`. You type it when you sign in |
| `FIRST_WORKSPACE_NAME` | the name people see, such as `Acme Co` |
| `FIRST_OWNER` | your own email address. Only this address can open the new board |
| `MAIL_FROM` | the address that sends sign-in links, on a domain you verified in Resend. To try it without a domain, use `Matano Brain <onboarding@resend.dev>`, which reaches only the address of your own Resend account |
| `BRAIN_ORIGIN` | the address of your board. If you do not know it yet, leave it for step 3 |

No password or key goes in this file.

## 3. Put it online

Make the tables:

```
npx wrangler d1 migrations apply brain --remote
```

Deploy:

```
npx wrangler deploy
```

The first time, it may ask you to pick a `workers.dev` name for your account. It prints your board's address, such as `https://brain.your-name.workers.dev`. Put that in `BRAIN_ORIGIN`, with no slash
at the end, and check the settings:

```
npm run check
```

It names anything still missing. When it says the settings are ready, deploy again:

```
npx wrangler deploy
```

## 4. Add the mail key

Make an API key in Resend, then run this and paste the key when it asks:

```
npx wrangler secret put RESEND_API_KEY
```

## 5. Sign in

Open your board's address, type the `FIRST_WORKSPACE` id and your email address, and open the link that arrives. Your
workspace is made when you ask for that first link, with you as its owner. No other address can claim it, and after that
the three `FIRST_` settings do nothing.

If no link arrives, see [below](#if-something-goes-wrong).

Next: [connect your assistants](connect.md). To add people, open **Members** on the board.

## Optional parts

**Your own domain.** In the Cloudflare dashboard, open the Worker, then Settings, then Domains & Routes, and add the
domain. Change `BRAIN_ORIGIN` to match and deploy again. The two have to agree, because sign-in links and connected
assistants use `BRAIN_ORIGIN`.

**Photos, video and PDFs on cards.** Turn on R2 in the Cloudflare dashboard, which asks for a payment method. Then make
a bucket:

```
npx wrangler r2 bucket create brain-uploads
```

Take the `#` off the three `r2_buckets` lines in `wrangler.toml` and deploy again.

**Ask Matano Brain.** A chat box that answers questions from your cards, using the Claude API, which Anthropic bills to
you:

```
npx wrangler secret put ANTHROPIC_API_KEY
```

**Time zone.** A new workspace runs on UTC. An owner changes it on the Agents page, under "This workspace's settings".

**Source code link.** If you change the code and other people use your board, the [license](../LICENSE) asks you to offer
them your source. Put its address in `SOURCE_URL` and deploy. The board then shows "Source code" under **More**.

**Read only.** To stop all changes for a while, for example before moving the board somewhere else, set `READ_ONLY`. Type
`1`, or a sentence for people to see:

```
npx wrangler secret put READ_ONLY
```

People can still sign in, read and export. Assistants can still read. To allow changes again:

```
npx wrangler secret delete READ_ONLY
```

## Other ways to sign in

**Google.** Make an OAuth client (Web application) in Google Cloud with the redirect address
`https://<your board>/auth/google/callback`. Put its id in `GOOGLE_CLIENT_ID`, then run
`npx wrangler secret put GOOGLE_CLIENT_SECRET` and paste the secret.

**Cloudflare Access.** Access does the sign-in, and the emailed link and Google are turned off. The setup, including the
paths assistants need, is in [reference.md](reference.md#sign-in-through-cloudflare-access-p36).

## Update

Get the new code, then run both, in this order:

```
npx wrangler d1 migrations apply brain --remote
```

```
npx wrangler deploy
```

Your board's address plus `/version` says which version it runs.

## Back up

This saves everything in the database to a file. It holds all your cards, so keep it somewhere private:

```
npx wrangler d1 export brain --remote --output brain-backup.sql
```

Files on cards are in the R2 bucket and are not in that file.

## Bring it back

**Something was deleted or changed by mistake.** Cloudflare can take the database back to any minute of the last 30 days
(7 on its free plan). Everything written after that minute is lost, so make a backup file first. Then, with your own time:

```
npx wrangler d1 time-travel restore brain --timestamp 2027-01-31T09:00:00Z
```

**The database itself is gone.** Fill a new one from your backup file. The file makes the tables too, so do not run the
migrations first:

```
npx wrangler d1 create brain-restored
```

Put the new name and id in `wrangler.toml` (`database_name` and `database_id`), then:

```
npx wrangler d1 execute brain-restored --remote --file brain-backup.sql
```

```
npx wrangler deploy
```

Your keys and the board's address stay as they were, because they belong to the Worker.

## If something goes wrong

- **"the sign-in mail could not be sent".** Resend refused it, or the key is missing. Check `RESEND_API_KEY` (step 4) and
  `MAIL_FROM`. With `onboarding@resend.dev`, only the address of your own Resend account gets mail.
- **No error, and no link arrives.** The page does not say when an address is not a member, so check what you typed
  against `FIRST_WORKSPACE` and `FIRST_OWNER`. Then look in your spam folder and at Resend's log. An address gets at most
  five links an hour.
- **The link opens the wrong site.** `BRAIN_ORIGIN` is not the address you open. Fix it and deploy again.
- **The `workers.dev` address answers 404 or "error code: 1042".** Some Cloudflare accounts cannot open their own
  `workers.dev` addresses. Give the board [your own domain](#optional-parts) instead; it works within a minute or two.
- **"no such table".** The migrations have not run. Run the first command in step 3.
- **You signed in with a mistake in `FIRST_WORKSPACE`.** Correct it, deploy and sign in to the new id. The first
  workspace stays, empty.
