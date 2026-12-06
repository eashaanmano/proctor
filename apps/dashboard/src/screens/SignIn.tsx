import { useEffect, useRef, useState } from 'react';
import { Pictogram } from '../components/Pictogram';
import { Button } from '../components/ui';
import { api, ApiError } from '../lib/api';

const NAME_KEY = 'proctor.reviewer';

/**
 * One admin token, printed when Proctor starts, plus the reviewer's name so every approval
 * in the ledger says who made it. The printed link fills the token in.
 */
export function SignIn({ onSignedIn }: { onSignedIn: (name: string) => void }) {
  const [token, setToken] = useState('');
  const [name, setName] = useState(() => localStorage.getItem(NAME_KEY) ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const tokenRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const fromLink = useRef(false);

  useEffect(() => {
    const hash = new URLSearchParams(location.hash.slice(1));
    const linkToken = hash.get('token');
    const linkName = hash.get('name') ?? localStorage.getItem(NAME_KEY);
    if (linkToken) {
      fromLink.current = true;
      setToken(linkToken);
      history.replaceState(null, '', location.pathname + location.search); // keep the token out of history
      // A link carrying both the token and a name (scripts, screenshots, a saved bookmark) signs straight in.
      if (hash.get('name') && linkName) void submit(linkToken, linkName);
      else (linkName ? null : nameRef.current)?.focus();
    } else {
      tokenRef.current?.focus();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = async (t = token, n = name) => {
    setError(null);
    if (!t.trim()) return setError('Paste the admin token Proctor printed when it started.');
    if (!n.trim()) return setError('Enter your name. Approvals you make are recorded under it.');
    setBusy(true);
    try {
      const me = await api.signIn(t.trim(), n.trim());
      localStorage.setItem(NAME_KEY, me.name);
      onSignedIn(me.name);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sign-in failed.');
      setBusy(false);
    }
  };

  return (
    <main className="signin">
      <form
        className="signin__plate"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        noValidate
      >
        <header className="signin__band">
          <Pictogram mark="held" size={22} />
          <span>Proctor</span>
        </header>
        <div className="signin__body">
          <h1>Sign in to review your agents</h1>
          <p className="dim">
            Use the link Proctor printed at startup, or paste the token from <code>.proctor/admin-token</code>.
          </p>
          <label className="field">
            <span>Admin token</span>
            <input
              ref={tokenRef}
              className="input input--code"
              type="password"
              autoComplete="current-password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              aria-invalid={error?.includes('token') || undefined}
            />
          </label>
          <label className="field">
            <span>Your name</span>
            <input
              ref={nameRef}
              className="input"
              autoComplete="name"
              placeholder="Shown on every approval you make"
              value={name}
              maxLength={60}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          {error && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}
          <Button type="submit" variant="primary" busy={busy} className="signin__submit">
            Sign in
          </Button>
        </div>
      </form>
    </main>
  );
}
