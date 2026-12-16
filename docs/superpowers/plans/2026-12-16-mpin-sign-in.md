# MPIN Sign-in Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Email code once, then a 6-digit MPIN: the sign-in page asks the server whether an email signs in with its MPIN or gets a code, and after every email-code sign-in the person sets an MPIN.

**Architecture:** Two new user columns (MPIN hash, wrong-try count) and one session column (until when this session may set an MPIN), behind new `Repo` methods in both repos (memory and Postgres). Three new API routes next to the email-code routes in `apps/api/src/app.ts`; `/email/verify` opens the MPIN window. The website's `AuthScreen` gets an MPIN step and a set-MPIN step.

**Tech Stack:** Hono API on Node (tsx, node:test), Postgres migrations in `apps/api/db/migrations`, Next.js website (`apps/web`), zod schemas.

**Spec:** `docs/superpowers/specs/2026-12-16-mpin-sign-in-design.md`

## Global Constraints

- MPIN: exactly 6 digits; refused: six of the same digit, `123456`, `654321` (400 `pin_weak`).
- 5 wrong MPINs in a row lock it (`PIN_TRIES = 5`); only a right MPIN or setting a new MPIN resets the count (an email code alone does not, so a locked MPIN stays locked until a new one is set).
- MPIN setup window: 30 minutes after an email-code sign-in, that session only (`PIN_SETUP_MINUTES = 30`).
- MPIN hashed with the existing scrypt `hashPassword` / `verifyPassword` (`apps/api/src/auth.ts`), stored in `users.pin_hash`, never in `password_hash`.
- `/api/auth/email/start` and `/api/auth/email/verify` keep their request shapes (the mobile app uses them); verify only adds `setPin: true` to its answer.
- Don't touch `apps/mobile`. Never run prettier on web files. Commit as G Kirtika <kg@aashita.ai>.

## Review Focus

- MPIN for an email that has no account, or a guest: the same 401 `pin_invalid` as a wrong MPIN, and nothing counts up anywhere. Test in Task 2.
- A locked MPIN that is then typed correctly: still 423 `pin_locked` (the lock is not a guess counter that a right guess clears). Test in Task 2.
- A session from passkey, Google, MPIN or signup (not an email code), or an email-code session older than 30 minutes, calling `POST /api/auth/pin`: 403 `pin_setup_expired`. Test in Task 2.
- Signing in with the old password route (`/api/auth/login`) using the MPIN as password: 401, it never matches. Test in Task 2.
- On the website, an older API without `/api/auth/email/method` (404 `not_found`): Continue falls back to sending a code. Covered by the Task 3 manual check.

---

### Task 1: Store the MPIN, the wrong tries and the setup window

**Files:**
- Create: `apps/api/db/migrations/0021_mpin.sql`
- Modify: `apps/api/src/repo.ts` (interface `Repo` + `MemoryRepo`)
- Modify: `apps/api/src/db/pg-repo.ts`
- Test: `apps/api/test/pg-repo.test.ts`

**Interfaces:**
- Produces (on `Repo`, both repos):
  - `getPin(userId: string): Promise<{ hash: string; failures: number } | undefined>` (undefined when no MPIN)
  - `setPin(userId: string, hash: string): Promise<void>` (also sets failures to 0)
  - `pinFailed(userId: string): Promise<number>` (adds one, returns the new count)
  - `resetPinFailures(userId: string): Promise<void>`
  - `allowPinSetup(tokenHash: string, until: Date): Promise<void>`
  - `pinSetupUntil(tokenHash: string): Promise<Date | undefined>` (undefined for no such session or none set)

- [ ] **Step 1: Migration** `0021_mpin.sql`: `alter table users add column pin_hash text, add column pin_failures integer not null default 0; alter table sessions add column pin_setup_until timestamptz;`
- [ ] **Step 2: Write the failing test** in `pg-repo.test.ts`, `test('MPIN and the setup window', opts, ...)`: on a new user `getPin` → `undefined`; after `setPin(id, 'h1')` → `{ hash: 'h1', failures: 0 }`; `pinFailed` twice returns `1` then `2`; `resetPinFailures` → failures `0`; `setPin` after failures resets to 0; `createSession('t1', id, …)`, `pinSetupUntil('t1')` → `undefined`, after `allowPinSetup('t1', d)` → equals `d` (compare `getTime()`); `pinSetupUntil('nope')` → `undefined`.
- [ ] **Step 3: Run it to see it fail**
  Run: `TEST_DATABASE_URL=postgres://localhost/songmate_test npm test -w api -- --test-name-pattern="MPIN"` (create the db `songmate_test` with `createdb` if missing; never point it at `songmate` or `songmate_main`)
  Expected: FAIL, `repo.getPin is not a function`.
- [ ] **Step 4: Implement** the six methods in `MemoryRepo` (a `pins` map by user id, and a `pinSetupUntil` field on the session entries) and in `PgRepo` (plain updates/selects on the new columns; `pinFailed` is `update … set pin_failures = pin_failures + 1 … returning pin_failures`).
- [ ] **Step 5: Run it to see it pass**, then `npm run typecheck -w api`. Expected: PASS, no type errors.
- [ ] **Step 6: Commit** `git add apps/api/db/migrations/0021_mpin.sql apps/api/src/repo.ts apps/api/src/db/pg-repo.ts apps/api/test/pg-repo.test.ts && git commit -m "Repo: MPIN, wrong tries and the MPIN setup window"`

### Task 2: API routes

**Files:**
- Modify: `apps/api/src/schemas.ts`, `apps/api/src/app.ts` (in the "6-digit code sent by email" section)
- Test: create `apps/api/test/mpin.test.ts` (copy the small `fakeMailer` from `sign-in.test.ts`; use `makeApp` from `./helpers.ts`)

**Interfaces:**
- Consumes: Task 1 `Repo` methods; `hashPassword`, `verifyPassword`, `hashToken`, `NO_PASSWORD_HASH` from `./auth.ts`; existing `limitPerAddress`, `accountOf`, `startSession`, `now`.
- Produces:
  - `POST /api/auth/email/method` body `{ email }` (reuse `EmailCodeStartBodySchema`) → 200 `{ method: 'pin' | 'code' }`; `'pin'` only for a non-guest account with an MPIN and failures `< 5`. Rate limit `limitPerAddress(c, 'email-method', 60)`. Works when the mailer is off.
  - `POST /api/auth/pin/login` body `PinLoginBodySchema = { email (as above), pin: z.string().max(20) }` → 200 `{ token, user }`. No account / guest / no MPIN / wrong MPIN under the limit → 401 `pin_invalid`, message `That MPIN isn’t right. N tries left.` (`1 try left.` for one) (for no account: `That email and MPIN don’t match.`). Locked before or by this try → 423 `pin_locked`, message `Too many wrong tries. Sign in with a code from your email.` Rate limit `limitPerAddress(c, 'login', 60)`.
  - `POST /api/auth/pin` body `PinBodySchema = { pin: z.string().max(20) }`, signed-in account only (guest → 401 `sign_in_required` as other account routes) → 204. No window or past it → 403 `pin_setup_expired`, `Sign in with a code from your email to set your MPIN.` Weak or not 6 digits → 400 `pin_weak`, `Pick 6 digits that aren’t easy to guess, like not 123456.`
  - `/api/auth/email/verify` answer gains `setPin: true`; it calls `allowPinSetup(hashToken(token), now() + 30 min)`.
  - Constants in `app.ts`: `PIN_TRIES = 5`, `PIN_SETUP_MINUTES = 30`; helper `isWeakPin(pin: string): boolean` (true unless `/^\d{6}$/`, or all one digit, or `123456` / `654321`).

- [ ] **Step 1: Write the failing tests** in `mpin.test.ts`:
  - `'MPIN: set after the email code, then sign in with it'`: email start+verify for `asha@example.com` → verify answer has `setPin: true`; `POST /api/auth/pin {pin:'482913'}` with its token → 204; `method` → `{method:'pin'}`; `pin/login` with `482913` → 200, same `user.id`.
  - `'MPIN: new email and no MPIN get a code'`: `method` for an unknown email → `code`; for an account made by code without setting an MPIN → `code`.
  - `'MPIN: five wrong tries lock it until an email code'`: wrong MPIN 4 times → 401 `pin_invalid` with messages ending `4 tries left.` and `1 try left.` (the first and the fourth); 5th wrong → 423 `pin_locked`; right MPIN now → 423; `method` → `code`; email code again → `method` still `code` until a new MPIN is set; after `POST /api/auth/pin` with the new session → `method` `pin` and the new MPIN signs in.
  - `'MPIN: a right MPIN resets the wrong tries'`: 3 wrong, 1 right (200), then 4 wrong are all 401.
  - `'MPIN: unknown email or a guest is pin_invalid and counts nothing'`.
  - `'MPIN: only a fresh email-code session can set one'`: session from `/api/auth/signup` → 403 `pin_setup_expired`; session from `pin/login` → 403; email-code session with the app's clock moved 31 minutes (use `makeApp`'s `now` dep if it has one, else `repo.allowPinSetup(hash, past)`) → 403; guest token → 401.
  - `'MPIN: weak ones are refused'`: `111111`, `123456`, `654321`, `12345`, `12a456` → 400 `pin_weak`.
  - `'MPIN: the old password route never takes the MPIN'`: after setting `482913`, `POST /api/auth/login {email, password:'482913'}` → 401.
- [ ] **Step 2: Run them to see them fail**: `npm test -w api -- --test-name-pattern="MPIN"`. Expected: FAIL (404 on the new routes, no `setPin`).
- [ ] **Step 3: Implement** the schemas and routes above in `app.ts`, right after `/api/auth/email/verify`. A wrong MPIN goes through `verifyPassword` against `NO_PASSWORD_HASH` when there is no MPIN, so answers take the same time.
- [ ] **Step 4: Run them to see them pass**, then the whole API suite and typecheck: `npm test -w api` and `npm run typecheck -w api`. Expected: all pass (592 before this work, plus the new ones).
- [ ] **Step 5: Commit** `git add apps/api/src/schemas.ts apps/api/src/app.ts apps/api/test/mpin.test.ts && git commit -m "API: sign in with an MPIN after one email code"`

### Task 3: Website sign-in page

**Files:**
- Modify: `apps/web/src/lib/api.ts`, `apps/web/src/components/screens/AuthScreen.tsx`

**Interfaces:**
- Consumes: Task 2 routes.
- Produces (in `api`): `emailMethod(email: string): Promise<{ method: "pin" | "code" }>` (auth false), `pinLogin(input: { email: string; pin: string }): Promise<AuthResponse>` (auth `"ifAny"`, like `emailVerify`), `setPin(pin: string): Promise<void>` (signed in). `AuthResponse` gains `setPin?: boolean`.

- [ ] **Step 1: `api.ts`**: add the three calls and `setPin?` on `AuthResponse`.
- [ ] **Step 2: `AuthScreen`**, keeping its patterns (`run`, `Spot`, `errorAt`, `codeInputClass`):
  - `Spot` adds `"pin" | "setPin"`. The email button reads **Continue**.
  - Continue: `run("email", () => api.emailMethod(em), …)`; `pin` → MPIN step for `em`; `code` → `sendCode(em, false)`. On `not_found` (older API) → `sendCode(em, false)`.
  - MPIN step: heading `Welcome back`, line `Enter your 6-digit MPIN for` + the email + **Change** (as the code step), one digit box (`codeInputClass`, `type="password"`, `autoComplete="current-password"`, `inputMode="numeric"`), signs in when 6 digits are in (like `enterCode`). Under it: `Forgot your MPIN?` link **Email me a code** → `sendCode(email, false)`. On 423 `pin_locked`: leave the MPIN step and `sendCode(email, false)`, showing the server's message above the code step's text. On 401: show the message, select the digits.
  - After `emailVerify` (and after `pinLogin`): `signIn(auth, …)` as `finish` does; if `auth.setPin` stay on the page in the set-MPIN step, else `router.push(dest)`.
  - Set-MPIN step: heading `Set your MPIN`, line `Next time, sign in with your email and this MPIN.`, two digit boxes `MPIN` and `Enter it again` (`autoComplete="new-password"`), button **Save MPIN**. Different → `The two MPINs don’t match.` Then `run("setPin", () => api.setPin(pin), () => router.push(dest))`; server errors show under the button.
- [ ] **Step 3: Check**: `npm run typecheck -w web` and `npm run lint -w web`. Expected: no errors.
- [ ] **Step 4: Try it in the browser** (local API with `SMTP_URL=` so codes print in the API log, on a scratch db): new email → code → set MPIN → app; sign out → Continue → MPIN → app; 5 wrong → code sent; Forgot → code → new MPIN. Check a phone-width window too.
- [ ] **Step 5: Commit** `git add apps/web/src/lib/api.ts apps/web/src/components/screens/AuthScreen.tsx && git commit -m "Website: MPIN step and set-MPIN step on the sign-in page"`

### Task 4: Ship

- [ ] **Step 1:** Whole-branch review, root typecheck `npm run typecheck`, `npm test -w api`.
- [ ] **Step 2:** Ask the owner before pushing to `main` (push deploys melody.aashita.ai; the migration runs when the API starts).
- [ ] **Step 3:** After the deploy: `sudo melody-ctl logs api` shows the new release started; on the live site a test sign-in with listurad2026@gmail.com: code → set MPIN → sign out → MPIN works.
