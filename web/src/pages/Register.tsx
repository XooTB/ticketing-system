import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError } from '../api';
import { useAuth } from '../auth';
import { EMAIL_RE, safeNext } from './Login';

export default function Register() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    // Same rules as the API's zod schema.
    const errs: Record<string, string> = {};
    if (name.trim().length < 1 || name.trim().length > 100) errs.name = 'Name must be 1–100 characters.';
    if (!EMAIL_RE.test(email)) errs.email = 'Enter a valid email.';
    if (password.length < 8) errs.password = 'Password must be at least 8 characters.';
    setErrors(errs);
    if (Object.keys(errs).length) return;

    setBusy(true);
    try {
      await register(name.trim(), email, password);
      navigate(safeNext(params.get('next')), { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'VALIDATION_ERROR' && Array.isArray(err.details)) {
        setErrors(Object.fromEntries(err.details.map((d: any) => [d.path, d.message])));
      } else if (err instanceof ApiError && err.code === 'EMAIL_TAKEN') {
        setErrors({ email: err.message });
      } else {
        setErrors({ form: err instanceof Error ? err.message : 'Registration failed' });
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card narrow" onSubmit={submit} noValidate>
      <h1>Create an account</h1>
      <label>
        Name
        <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
      </label>
      {errors.name && <p className="error">{errors.name}</p>}
      <label>
        Email
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
      </label>
      {errors.email && <p className="error">{errors.email}</p>}
      <label>
        Password (at least 8 characters)
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
      </label>
      {errors.password && <p className="error">{errors.password}</p>}
      {errors.form && <p className="error">{errors.form}</p>}
      <button type="submit" disabled={busy}>
        {busy ? 'Creating…' : 'Register'}
      </button>
      <p className="muted">
        Already registered? <Link to="/login">Log in</Link>
      </p>
    </form>
  );
}
