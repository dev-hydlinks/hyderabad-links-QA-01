// FIXTURE — not application code, and not compiled.
//
// This is the login form as it stood when it carried a local-development banner into production.
// `scripts/check-login-auth-state.test.mjs` scans it to prove its detector works: two tests there
// assert the real website is clean, and without this file they would pass equally well against a
// detector that read nothing at all.
//
// It lives under `scripts/fixtures/` because neither app's tsconfig reaches outside its own
// directory, so nothing typechecks or builds it, and the orphan guard only walks `apps/*/src`.
//
// Do not "fix" the text below. Being wrong is the whole job.

export function LoginForm({ devHint }: { devHint: boolean }) {
  return (
    <form>
      {devHint ? (
        <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Local development: no SMS is sent. Look for &quot;login code&quot; in the window running the API.
        </p>
      ) : null}
    </form>
  );
}
