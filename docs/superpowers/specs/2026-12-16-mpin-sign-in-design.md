# MPIN sign-in (email code once, then a 6-digit MPIN)

## Why
Typing a code from an email at every sign-in is slow and people give up. The owner wants: sign up
(or sign in the first time) with the email code, set an MPIN right after, and from then on sign in
with email + MPIN.

## What the user sees
1. Sign-in page: email field, button **Continue** (was "Email me a code").
2. The server says which step comes next for that email:
   - **MPIN set** (and not locked): an MPIN box, 6 digits, signs in when all 6 are in.
     Below it: "Forgot your MPIN? Email me a code".
   - **otherwise** (new email, no MPIN yet, locked): the code is sent and the existing code step shows.
3. After a correct email code: **Set your MPIN** screen, MPIN twice, Save, then into the app.
   This shows after every email-code sign-in (new account, old account without MPIN, forgot, locked).
4. 5 wrong MPINs in a row lock the MPIN: the page says so and sends a code right away (and any
   later Continue sends a code too); after the code the person sets a new MPIN. A right MPIN or a new MPIN resets
   the count; an email code alone does not.
5. Passkey and Google sign-in stay as they are.

## Decisions
- Owner: the server tells the page whether to ask for the MPIN (option A). Accepted trade-off: anyone
  can learn whether an email has a Melody account with an MPIN.
- Claude's calls:
  - 6 digits (4 is too easy to guess). Refuse six of the same digit and 123456 / 654321.
  - MPIN kept in its own column (`users.pin_hash`, scrypt like passwords) with `users.pin_failures`,
    not in `password_hash`: the old email+password login must never accept an MPIN without the lock.
  - Setting an MPIN needs a session that an email code started in the last 30 minutes
    (`sessions.pin_setup_until`), so only someone who proved the email can set one.
  - `POST /api/auth/email/start` and `/verify` keep their shapes (the mobile app uses them); verify
    adds `setPin: true`.

## API
- `POST /api/auth/email/method {email}` → `{ method: "pin" | "code" }` (rate limited per address).
- `POST /api/auth/pin/login {email, pin}` → session. Wrong: 401 `pin_invalid` with tries left.
  Fifth wrong or already locked: 423 `pin_locked`.
- `POST /api/auth/pin {pin}` (signed in) → 204. 403 `pin_setup_expired` without a fresh email-code session.

## Approaches considered
- **Server tells the page (chosen):** works on every device, leaks account existence.
- Browser remembers emails that have an MPIN: no leak, but an email code on every new device.
- MPIN box for every email with a "new here / forgot" link: no leak, but new users get a confusing first step.

## Not in scope
Mobile app (apps/mobile), changing the MPIN from settings, Google sign-in setting an MPIN.
