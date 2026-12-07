import { useEffect, useState, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { Check, LogOut, Trash2 } from 'lucide-react';
import { useAuth } from '../auth';
import { PasswordInput } from '../components/PasswordInput';

const joined = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

// Estado de cada formulario: ocupado, error del servidor y mensaje de éxito.
function useFormState() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const run = async (action: () => Promise<void>, success?: string) => {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      await action();
      if (success) setDone(success);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, done, setError, run };
}

export function Profile() {
  const { user, loading, updateName, changePassword, logoutAll, deleteAccount } = useAuth();
  // A dónde ir cuando la sesión se cierra desde aquí (si no, se redirigiría al login).
  const [leaveTo, setLeaveTo] = useState<string | null>(null);

  const [name, setName] = useState(user?.name ?? '');
  useEffect(() => setName(user?.name ?? ''), [user?.name]);
  const nameForm = useFormState();

  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const passwordForm = useFormState();

  const sessions = useFormState();

  const [deletePassword, setDeletePassword] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const deleteForm = useFormState();

  if (loading) return <p className="muted">Loading…</p>;
  if (!user) return <Navigate to={leaveTo ?? '/login?next=%2Fprofile'} replace />;

  const onName = (e: FormEvent) => {
    e.preventDefault();
    nameForm.run(() => updateName(name.trim()), 'Name updated.');
  };

  const onPassword = (e: FormEvent) => {
    e.preventDefault();
    if (next !== repeat) return passwordForm.setError("The new passwords don't match.");
    passwordForm.run(async () => {
      await changePassword(current, next);
      setCurrent('');
      setNext('');
      setRepeat('');
    }, 'Password changed. You have been logged out on your other devices.');
  };

  const onLogoutAll = () =>
    sessions.run(async () => {
      setLeaveTo('/login');
      await logoutAll();
    });

  const onDelete = (e: FormEvent) => {
    e.preventDefault();
    deleteForm.run(async () => {
      setLeaveTo('/?account=deleted');
      await deleteAccount(deletePassword);
    });
  };

  return (
    <div className="profile">
      <h1>Your profile</h1>
      <p className="muted">
        {user.email} · member since {joined(user.createdAt)}
      </p>

      <section className="panel" aria-labelledby="p-name">
        <h2 id="p-name">Name</h2>
        <form onSubmit={onName} className="form">
          <div className="field">
            <label htmlFor="name">Display name</label>
            <input
              id="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              maxLength={100}
              autoComplete="name"
            />
          </div>
          {nameForm.error && <p className="error" role="alert">{nameForm.error}</p>}
          {nameForm.done && <p className="success" role="status"><Check size={16} aria-hidden="true" /> {nameForm.done}</p>}
          <div>
            <button type="submit" disabled={nameForm.busy || !name.trim() || name.trim() === user.name}>
              {nameForm.busy ? 'Saving…' : 'Save name'}
            </button>
          </div>
        </form>
      </section>

      <section className="panel" aria-labelledby="p-password">
        <h2 id="p-password">Password</h2>
        <form onSubmit={onPassword} className="form">
          <PasswordInput label="Current password" value={current} onChange={setCurrent} autoComplete="current-password" />
          <PasswordInput
            label="New password"
            value={next}
            onChange={setNext}
            autoComplete="new-password"
            minLength={8}
            hint="At least 8 characters."
          />
          <PasswordInput
            label="Repeat new password"
            value={repeat}
            onChange={setRepeat}
            autoComplete="new-password"
            minLength={8}
          />
          {passwordForm.error && <p className="error" role="alert">{passwordForm.error}</p>}
          {passwordForm.done && <p className="success" role="status"><Check size={16} aria-hidden="true" /> {passwordForm.done}</p>}
          <div>
            <button type="submit" disabled={passwordForm.busy || !current || !next || !repeat}>
              {passwordForm.busy ? 'Changing…' : 'Change password'}
            </button>
          </div>
        </form>
      </section>

      <section className="panel" aria-labelledby="p-sessions">
        <h2 id="p-sessions">Sessions</h2>
        <p className="muted">
          Lost a phone or logged in on a shared computer? This logs you out everywhere, including here.
        </p>
        {sessions.error && <p className="error" role="alert">{sessions.error}</p>}
        <button className="secondary" onClick={onLogoutAll} disabled={sessions.busy}>
          <LogOut size={17} aria-hidden="true" /> {sessions.busy ? 'Logging out…' : 'Log out of all devices'}
        </button>
      </section>

      <section className="panel panel-danger" aria-labelledby="p-delete">
        <h2 id="p-delete">Delete account</h2>
        <p className="muted">
          Your account and all your saved concerts and agenda are deleted for good. This can't be undone.
        </p>
        {!confirmDelete ? (
          <button className="danger-outline" onClick={() => setConfirmDelete(true)}>
            <Trash2 size={17} aria-hidden="true" /> Delete my account…
          </button>
        ) : (
          <form onSubmit={onDelete} className="form">
            <PasswordInput
              label="Enter your password to confirm"
              value={deletePassword}
              onChange={setDeletePassword}
              autoComplete="current-password"
            />
            {deleteForm.error && <p className="error" role="alert">{deleteForm.error}</p>}
            <div className="form-actions">
              <button type="submit" className="danger" disabled={deleteForm.busy || !deletePassword}>
                <Trash2 size={17} aria-hidden="true" /> {deleteForm.busy ? 'Deleting…' : 'Delete account permanently'}
              </button>
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  setConfirmDelete(false);
                  setDeletePassword('');
                  deleteForm.setError(null);
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
