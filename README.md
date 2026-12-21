# Team 86 ToDo

## 1. Project overview

Team 86 ToDo is a responsive task-management web application built for the ATF
Warm-up Challenge. It helps users organize work into personal lists, track
unfinished tasks, and see progress as tasks change.

Each account has its own private lists and tasks. Firebase Authentication
handles sign-in, and Firestore security rules enforce ownership independently
of the frontend.

## 2. Features

- Register with an email address and password, sign in, and sign out.
- Persist authentication sessions across page refreshes.
- Create and rename personal task lists.
- Securely delete a list and its tasks through an authenticated callable Cloud
  Function. Cleanup is paginated and retryable; direct client-side list
  deletion is denied by Firestore rules.
- Create tasks, edit their titles, mark them complete, reopen them, and delete
  them.
- Receive real-time task and list updates, including live unfinished-task
  counts.
- Use a responsive dashboard with loading, empty, confirmation, and error
  states.
- Keep user data isolated using owner-scoped queries, server-side ownership
  checks, and Firestore Security Rules.

## 3. Technology stack

- React 19, TypeScript, and Vite.
- Firebase Authentication for email/password accounts.
- Cloud Firestore for user profiles, lists, and tasks.
- Firebase Cloud Functions (callable Functions v2) for secure list deletion.
- Firebase Emulator Suite for local Auth, Firestore, and Functions testing.
- Node.js test runner, `@firebase/rules-unit-testing`, and Oxlint.

## 4. Prerequisites

- Node.js 22 LTS (22.12 or later). This satisfies the Vite engine requirement
  and matches the Functions runtime configured in `functions/package.json`.
- npm, included with Node.js.
- Java for the Firestore Emulator. The current local setup was verified with
  Java 21. Firebase CLI 15.40.0 warns that a future Firebase CLI 16 release
  will drop support for Java versions below 25; recheck this requirement when
  upgrading the CLI.
- The repository's Firebase CLI is installed with the frontend development
  dependencies and can be run with `npx firebase`.
- A Firebase project and registered web app are required for production
  configuration. Local emulator development uses the demo project ID described
  below.

## 5. Installation and local setup

Clone the repository and install the frontend and Functions dependencies:

```sh
git clone <repository-url>
cd <repository-directory>
npm ci
npm ci --prefix functions
```

Copy `.env.example` to `.env.local`:

```powershell
Copy-Item .env.example .env.local
```

On other shells, use `cp .env.example .env.local`. Set the six
`VITE_FIREBASE_*` variables listed in the example. The app requires them to be
non-empty. For local emulator-only development, placeholder web-app values are
sufficient because development mode connects Auth, Firestore, and Functions to
local emulators. For production builds, use the values for the intended
Firebase web app.

Never commit `.env.local`, service-account keys, or other private credentials.
The Firebase web-app configuration is client configuration; it does not replace
Firestore rules or server-side authorization.

## 6. Firebase configuration

### Local and production separation

The `.firebaserc` default project is `demo-team-86-todo`, reserved for emulator
use. In development, `src/lib/firebase.ts` selects that demo project ID and
connects to local emulators. The emulator commands below also pass the demo
project explicitly; Firebase's demo project mode prevents accidental access to
non-emulated Firebase services.

In production builds, the app uses `VITE_FIREBASE_PROJECT_ID` and the other
Firebase web-app values supplied at build time. Emulator connections are only
made in development mode. Always explicitly select the real production project
for deployment; never deploy to `demo-team-86-todo`.

### Firebase project setup

For a production project:

1. Register a Firebase web app and place its web configuration values in the
   deployment environment.
2. Enable Email/Password under Firebase Authentication sign-in providers.
3. Create the Cloud Firestore database.
4. Add the deployed application domain to Firebase Authentication's authorized
   domains.
5. Deploy the repository's Firestore rules:

   ```sh
   npx firebase deploy --only firestore:rules --project <production-project-id>
   ```

The rules require an active user profile, restrict list and task access to the
owner, validate document fields, and prevent clients from deleting list
documents directly.

### Secure list deletion

The frontend calls the `deleteList` callable in `us-central1`. The function
uses the authenticated UID, checks that the user's profile is active and the
list is theirs, marks the list as deleting, and removes associated tasks in
bounded pages. It verifies task ownership and only removes the parent list
after confirming no tasks remain. The process is coordinated, idempotent, and
safe to retry after partial failure.

The Functions package is separate from the frontend dependencies. Build it
before starting the Functions Emulator or deploying the callable.

## 7. Local development

First build the callable Function:

```sh
npm run build:functions
```

Start the three required development emulators in one terminal:

```sh
npx firebase emulators:start --project demo-team-86-todo --only auth,firestore,functions
```

The default development ports from `firebase.json` are:

| Emulator | Port |
| --- | ---: |
| Authentication | 9099 |
| Firestore | 8080 |
| Functions | 5001 |

In a second terminal, start Vite:

```sh
npm run dev
```

Open the local URL printed by Vite (normally `http://localhost:5173`). Use the
registration form to create a local test account; it exists in the Auth
Emulator, not in production Firebase. Create lists and tasks in the dashboard
to exercise the app. Stop the development emulators with Ctrl+C in their
terminal.

## 8. Automated testing

Run the available checks from the repository root:

```sh
npm run lint
npm run build
npm run build:functions
npm run test:rules:isolated
npm run test:list-deletion:emulators
npm run test:auth:emulators
```

The emulator integration scripts use isolated configurations and the
`demo-team-86-todo` project:

| Command | Emulators and ports |
| --- | --- |
| `npm run test:rules:isolated` | Firestore 8081 |
| `npm run test:list-deletion:emulators` | Auth 9199, Firestore 8081, Functions 5002 |
| `npm run test:auth:emulators` | Auth 9399, Firestore 8182 |

Each emulator runner starts only the configured services for that test run and
shuts down that run when the tests finish. The rules and list-deletion suites
share Firestore port 8081, so run emulator suites sequentially. Do not run
integration tests against manually populated development emulators. In
particular, the lower-level `npm run test:rules` and `npm run test:auth` scripts
use the default development emulator ports; prefer the isolated commands above.

## 9. Production deployment

Production deployment has **not** been performed. No public application URL or
production test account is documented here.

### Netlify

1. Push the approved repository to GitHub and connect that repository to a
   Netlify site.
2. Set the build command to `npm run build` and the publish directory to
   `dist`.
3. Add these build environment variables in Netlify using the web-app
   configuration for the production Firebase project:

   - `VITE_FIREBASE_API_KEY`
   - `VITE_FIREBASE_AUTH_DOMAIN`
   - `VITE_FIREBASE_PROJECT_ID`
   - `VITE_FIREBASE_STORAGE_BUCKET`
   - `VITE_FIREBASE_MESSAGING_SENDER_ID`
   - `VITE_FIREBASE_APP_ID`

4. Add the resulting Netlify domain to Firebase Authentication's authorized
   domains.
5. Deploy and verify registration, sign-in, list/task operations, data
   isolation, and list deletion against the production project.

### Firebase rules and Functions

Use the actual production project ID in every deployment command. Do not rely
on the `.firebaserc` default, which is the emulator demo project.

Deploy Firestore rules:

```sh
npx firebase deploy --only firestore:rules --project <production-project-id>
```

Cloud Functions deployment requires the Firebase **Blaze** billing plan.
Review current Functions, Cloud Build, and Firestore pricing and enable billing
on the intended production project before deployment. Then build and deploy
the callable:

```sh
npm run build:functions
npx firebase deploy --only functions:deleteList --project <production-project-id>
```

The callable is configured for Node.js 22 in `functions/package.json` and the
`us-central1` region in `functions/src/index.ts`. These commands are deployment
instructions, not evidence of a completed deployment.

## 10. Known limitations and operational status

- Task search is visibly disabled and is not implemented.
- The dashboard currently exposes task titles and completion status; it does
  not provide task description or due-date editing.
- Password reset and account deletion are not implemented.
- The application and callable have not been deployed to production. Production
  Firebase setup, Netlify configuration, billing, public URL, and production
  behavior remain to be verified.
- Cloud Functions deployment requires Blaze billing. Local Firestore emulator
  use requires Java; see the prerequisite note for the current CLI warning.

## 11. Assignment submission and test account

Before submission, create a test account in the deployed application using the
team's chosen email address. Do not place its password in this repository,
README, source code, or screenshots. Share credentials with evaluators only
through an approved private channel.

Sign in to that account, create at least one list, add multiple tasks, mark at
least one task complete, and leave at least one task unfinished. Verify the
unfinished count, sign out and back in, and confirm the list and task states
persist. Do not use emulator-only test accounts as the production submission
account.
