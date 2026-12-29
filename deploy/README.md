# Melody on melody.aashita.ai

Runs on **aashita-general** (69.62.80.185). nginx serves the site with Let's Encrypt HTTPS:
`/api/` goes to the API (`melody-api`, 127.0.0.1:8040) and everything else to the website
(`melody-web`, 127.0.0.1:3040). The data is in Postgres database `melody` on the same box, and
recordings are in `/var/www/Projects/melody/data/uploads`.

| What | Where |
|---|---|
| Settings and keys | `/etc/sites/melody.env` (root only, never in git) |
| Releases | `/var/www/Projects/melody/releases/<sha>`, `current` points at the live one (the 3 newest are kept) |
| Services | `melody-api.service`, `melody-web.service`, `melody-split.service` (user `s-melody`) |
| Stem split venv | `/var/www/Projects/melody/split-venv` -> `split-venvs/<hash>` (built by `deploy/split-setup.sh`) |
| nginx | `/etc/nginx/sites-available/melody.aashita.ai.conf` (copy of `deploy/nginx/`) |

## Deploy

**Automatic on every push to `main`.** GitHub's webhook calls the webhook agent
(https://webhook.aashita.ai, project `melody`, id 33), which runs
`/var/www/Projects/webhook-agent/remote/melody-deploy.sh` -> `/var/www/Projects/melody/git-deploy.sh`. That fetches
`main` (the repo is public, no key needed), unpacks it as a new release and runs `deploy/release.sh`:
`npm ci`, the website build, switch over, health check, and back to the previous release if the
new one isn't healthy. The result is emailed to rkhan@aashita.ai and kg@aashita.ai.

By hand:

```sh
bash deploy/deploy.sh                                              # from this Mac: the committed HEAD
ssh aashita-general-root 'FORCE=1 bash /var/www/Projects/melody/git-deploy.sh'   # on the server: origin/main again
```

`git-deploy.sh` itself is a copy on the server: after changing it, run the first-time setup
command below again (it leaves the env file and database alone).

## Keys and settings

Edit the env file, then restart the API:

```sh
ssh aashita-general-root 'nano /etc/sites/melody.env && systemctl restart melody-api'
```

Real AI lyrics and coaching are set to OpenAI (`AI_MODE=live`, `AI_PROVIDER=openai`,
`OPENAI_MODEL=gpt-6-sol`: this OpenAI project has no access to gpt-6-luna). Until `OPENAI_API_KEY` has a value the API stays on the free samples.
Add or change the key without it showing on screen or in shell history:

```sh
ssh -t aashita-general-root 'read -rsp "OpenAI key: " K; echo; sed -i "/^OPENAI_API_KEY=/d" /etc/sites/melody.env; echo "OPENAI_API_KEY=$K" >> /etc/sites/melody.env; systemctl restart melody-api; sleep 3; curl -s 127.0.0.1:8040/health; echo'
```

`/health` then shows `"aiMode":"live"`. Each song draft and coaching call is billed to that key.

For real songs from the office GPU PC, the server must first reach that PC privately (Tailscale).
Then set:

```
MUSIC_PROVIDER=acestep
ACESTEP_URL=http://<gpu-pc>:8001
STEM_SPLIT_URL=http://<gpu-pc>:8002
STEM_SPLIT_API_KEY=...         # the same value as SPLIT_API_KEY on the GPU PC
NEXT_PUBLIC_API_URL=https://melody.aashita.ai
```

The website is built with `NEXT_PUBLIC_API_URL`, or with `https://melody.aashita.ai` when the env
file has none (`release.sh`), so song search and the own-voice card always show. A change to it
needs a redeploy (`bash deploy/deploy.sh`), not only a restart.

Existing-song search (YouTube catalog songs) is on by the owner's decision (4 Dec 2026), knowing
that downloading from YouTube breaks its terms and the songs' copyright. YouTube blocks this
server's address for lookups and downloads ("Sign in to confirm you're not a bot"; search still
works), so those run on the GPU PC:

```
CATALOG_ENABLED=1
CATALOG_DOWNLOAD=split         # video lookups and downloads on the stem-split service
```

The server needs `yt-dlp` (search; the standalone binary in `/usr/local/bin`, not apt's: every
deploy installs it with `deploy/tools-setup.sh` and fetches it again when it is a week old) and
`ffmpeg`; the GPU PC needs the current `server.py` + `youtube.py` and yt-dlp in its venv (see
`apps/stem-split/README.md`). A restart is enough: the website asks `GET /api/catalog` whether
search is on. The API log then says `catalog: on (private testing, downloads on the GPU box)`.
To switch it off again, set `CATALOG_ENABLED=0` and restart.

## Songs while the GPU PC is off (stem split on the server)

When the GPU PC is off, songs are made with Lyria and split into parts on this server by
`melody-split.service` (`apps/stem-split` on the CPU, 127.0.0.1:4262, `LOCAL_SPLIT_URL` in the env
file). Every deploy runs `deploy/split-setup.sh` as root: it builds the Python 3.12 venv from
`apps/stem-split/requirements-cpu.txt` only when that file changes (about a minute, 1.5 GB, in
`split-venvs/<hash>`, then `split-venv` points at it), fetches the htdemucs weights into
`data/torch`, and installs and enables the unit when it changes. `release.sh` restarts it with the
API and checks `127.0.0.1:4262/health`; a failure there only warns, the site still goes live.

```sh
systemctl status melody-split --no-pager; curl -s 127.0.0.1:4262/health
journalctl -u melody-split -n 50 --no-pager   # root; melody-ctl on dc1 knows only api and web
```

## Sign-in

Everyone signs in before using the app (5 Dec 2026): with Google, a passkey (fingerprint, face or
screen lock) or email and password. Guests can no longer get into the website; a guest from before
who makes an account on the same browser keeps their songs.

Passkeys need nothing on the server. Google needs a client id:

1. Google Cloud Console → APIs & Services → OAuth consent screen: app name Melody, support email,
   authorised domain `aashita.ai`.
2. Credentials → Create credentials → OAuth client ID → Web application. Authorised JavaScript
   origins: `https://melody.aashita.ai` (and `http://localhost:3001` for development). No redirect
   URI is needed.
3. Put the client id (not a secret) in the env file and restart the API; the button appears on the
   next page load:

```sh
ssh aashita-general-root 'echo "GOOGLE_CLIENT_ID=<id>.apps.googleusercontent.com" >> /etc/sites/melody.env && systemctl restart melody-api'
```

### Apple, phone, Discord, Facebook, Microsoft

The sign-in popup has these buttons too. Each works once its keys are in `/etc/sites/melody.env`
(restart the API; until then the button says it is not set up). Where a provider asks for a return
(redirect) address, give `https://melody.aashita.ai/auth/callback`, and for development
`http://localhost:3000/auth/callback`.

| Button | Env keys | Where to get them |
|---|---|---|
| Apple | `APPLE_CLIENT_ID` | Apple Developer account (paid): a **Services ID** with Sign in with Apple, domain `melody.aashita.ai`, the return address above. The id is not a secret. |
| Phone | `MSG91_AUTH_KEY`, `MSG91_TEMPLATE_ID` | MSG91, with a DLT-approved OTP template (needed for SMS in India). |
| Phone (instead) | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` | Twilio. Used when all three are set. |
| Discord | `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | discord.com/developers → application → OAuth2 → Redirects. |
| Facebook | `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET` | developers.facebook.com → app with Facebook Login. Going live needs a privacy policy page. |
| Microsoft | `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` | Azure portal → App registrations: any organisation and personal accounts, platform Web. The secret expires: note the date. |

Every SMS costs money: a number gets at most 3 codes an hour, and all numbers together 200 an hour
(`SMS_HOURLY_LIMIT`). Without SMS keys a local server prints the code in the API's log; in
production phone sign-in is off.

An account is joined to an existing one by email only when the provider says the email is verified.
Facebook never does, and Microsoft only for personal accounts (or a verified work domain).

## Logs and status

```sh
ssh aashita-general-root 'systemctl status melody-api melody-web melody-split --no-pager'
ssh aashita-general-root 'journalctl -u melody-api -f'
```

## First-time setup (done 3 Dec 2026)

```sh
tar -c deploy | ssh aashita-general-root 'd=$(mktemp -d) && tar -x -C $d && bash $d/deploy/server-setup.sh'
```

Then follow the header of `deploy/nginx/melody.aashita.ai.conf` for nginx and certbot.
