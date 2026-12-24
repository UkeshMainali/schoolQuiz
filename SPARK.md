# Spark release and staging

## Production deployments

Netlify tracks main on UkeshMainali/schoolQuiz. The production build installs locked server dependencies, runs tests/build-site.cjs and publishes dist with the ees function. It has no database migration, seeding, rules or index deployment step. Keep the existing production-only environment variables in Netlify. Never commit credentials. The free plan makes production variables available during builds, so review all changes to build code and dependencies before merging.

To verify a release, run node tests/build-check.cjs and node tests/core.mjs. After publishing, run node tests/check-host.cjs https://takedigiquiz.netlify.app to compare a clean local production build with the public site. Review rules separately before any manual Firebase release.

This replaces the earlier Firebase Functions deployment steps. The app uses Firebase Authentication and Firestore on Spark plus a Netlify Function running Node 22. A static upload alone cannot provide secure sign-in. Existing school records require no migration.

## Trust boundaries

- Browser requests to /.netlify/functions/ees carry a Firebase ID token. The server verifies the token, including revocation, and derives the UID from it. It accepts only studentAccess, studentQuizzes and quizBank. The server checks sessions, school policies, roles, grants and quiz availability. It owns protected question selection and attempt creation.
- Optional personal codes preserve the existing school policy. Knowing a class and roll number does not prove identity. Use required personal codes for assessed classes where identity assurance is needed. Verify roster and code coverage first. The results and examination checks still apply.
- Result changes and their immutable, admin-readable history entries commit together. Firestore rules validate actor, time and before/after scores. Old clients cannot write unaudited results under these rules. Administrative SDK and console writes bypass rules and do not create history automatically. Restrict access to those tools. Existing historical gaps remain.
- Quotas apply to both [Firestore](https://firebase.google.com/docs/firestore/quotas) and [Netlify](https://www.netlify.com/pricing/). History adds a result read and a history write plus rule checks. Load-test expected school traffic before scheduling exams. Keep both projects on free plans, monitor usage and plan for quota exhaustion.

## Original school project on this PC

Run Start-School.cmd and wait for the live school message. Use http://127.0.0.1:4174/ for students and http://127.0.0.1:4174/dashboard.html for staff. Only this PC can reach that address. Sign in using existing school accounts. Actions here affect the original project, including normal session and activity writes. Use Start-Demo.cmd for practice.

The school launcher requires the existing Firebase CLI application credential on this trusted Windows account. It checks Firestore and Auth access before serving pages. It never publishes credentials or changes billing. If the credential is revoked, renew the local Firebase sign-in. Never share that credential with a hosting service. A public release needs its own runtime identity.

## Interactive local demo

On this Windows workstation, run Start-Demo.cmd once and wait for the ready message. Keep its window open. Use http://127.0.0.1:4173/dashboard.html with demo username admin and password Demo-test-123! or http://127.0.0.1:4173/ with grade 6, section A, roll 1 and code STAGE123. These are synthetic records. Never enter school credentials here. A static server alone cannot run the login service.

The launcher uses the installed Firebase CLI or this workstation's temporary tools directory, Node, Java and the installed functions dependencies. Stop with Ctrl+C in the launch window. Demo changes are temporary. Run node tests/demo-login.cjs with playwright-core available to verify both forms against a running demo. Stop the demo before running the automated emulator suite because both use the same ports.

## Isolated rehearsal

Install Node 22, Firebase CLI, Java, Chrome and playwright-core. Use a clean checkout, with playwright-core available to Node. No live credentials are needed. Localhost uses demo-ees automatically.

```powershell
npm.cmd ci --prefix functions
node tests/build-check.cjs
node tests/core.mjs
$env:EES_PRINT_CHECK="1"
node tests/browser.cjs
firebase emulators:exec --project demo-ees --only "auth,firestore" "node functions/emulator.test.cjs && node tests/staging.cjs"
```

The staging harness seeds synthetic records, serves the Netlify handler locally and blocks browser connections outside loopback except the Firebase SDK CDN. The legacy import probe deliberately attempts the old oversized commit. The current importer must pass all sequential groups. To check a locally packaged handler, package netlify/functions with Netlify zip-it-and-ship-it using esbuild, Node 22 and archiveFormat none into tests/.pack. Set EES_PACKAGED=1 before running tests/staging.cjs. This exercises the bundled code without publishing it.

## Separate hosted staging

Use a separate Spark project, a separate Netlify site and synthetic data. Do not reuse production credentials or attach a preview branch to live data. Enable anonymous and email/password Auth in staging. Install the matching Firestore rules and indexes there. Verify the target project before any release.

Configure these values in the trusted host's environment, outside the repository and browser. Never paste a private key into chat or a public build variable.

| Setting | Value |
|---|---|
| EES_PROJECT_ID | Staging Firebase project ID, available to build and function |
| EES_WEB_CONFIG | Public Firebase web app JSON for the same staging project. Only apiKey, appId, authDomain and projectId are published |
| EES_SERVICE_ACCOUNT | Private JSON with project_id, client_email and private_key for a dedicated staging runtime identity. Grant only necessary Firestore data access and Auth user lookup. No project administration |
| EES_RELEASE | staging |

Limit credentials to trusted contexts. If variable scopes are unavailable on the host, disable untrusted preview builds, use a dedicated site and restrict repository and build access. Never expose the runtime identity to forks. See [Netlify environment configuration](https://docs.netlify.com/build/functions/environment-variables/).

Use netlify.toml for the build and publish only dist. Test login, role grants, exams, exports, grade history, archive and recovery with a synthetic class. Check cold starts, routing, token verification, quota use and logs. Local emulators cannot validate hosted IAM, domain configuration or free-tier capacity.

## Future release

Only after separate approval, preserve backups and the prior site, rules and indexes. Schedule a coordinated rules and client release outside exams. Only the production context with EES_RELEASE set to production may build against the original project. Never copy production secrets into staging. Roll back the site and matching rules together if checks fail. Do not change quiz opening, portal visibility, codes or previous records as a side effect of release.
