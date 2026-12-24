import { useEffect, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { ApiError } from '../services/api';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onLogin: (email: string, password: string) => Promise<unknown>;
  onSignup: (name: string, email: string, password: string) => Promise<unknown>;
}

export function AuthModal({ open, onClose, onLogin, onSignup }: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === 'login') {
        await onLogin(email, password);
      } else {
        await onSignup(name, email, password);
      }
      setName('');
      setEmail('');
      setPassword('');
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="w-full max-w-sm rounded-xl border border-pitch-700 bg-pitch-900 p-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 id="auth-modal-title" className="text-base font-bold text-white">
            {mode === 'login' ? 'Sign in to Krikbuzz Live' : 'Create a fan account'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sign in modal"
            className="rounded p-1 text-zinc-400 hover:bg-pitch-800 hover:text-white focus:outline-none focus:ring-2 focus:ring-turf-500"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 rounded-md border border-pitch-800 bg-pitch-950 p-0.5 text-xs font-medium">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError(null);
            }}
            className={`rounded py-1.5 transition ${
              mode === 'login' ? 'bg-pitch-800 text-white' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('signup');
              setError(null);
            }}
            className={`rounded py-1.5 transition ${
              mode === 'signup' ? 'bg-pitch-800 text-white' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Sign up
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          {mode === 'signup' && (
            <div>
              <label htmlFor="auth-name" className="mb-1 block text-xs text-zinc-300">
                Display name
              </label>
              <input
                id="auth-name"
                type="text"
                required
                minLength={1}
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Virat Fan"
                className="w-full rounded-md border border-pitch-700 bg-pitch-950 px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-turf-500 focus:outline-none focus:ring-1 focus:ring-turf-500"
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-email" className="mb-1 block text-xs text-zinc-300">
              Email
            </label>
            <input
              id="auth-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="fan@example.com"
              className="w-full rounded-md border border-pitch-700 bg-pitch-950 px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-turf-500 focus:outline-none focus:ring-1 focus:ring-turf-500"
            />
          </div>

          <div>
            <label htmlFor="auth-password" className="mb-1 block text-xs text-zinc-300">
              Password
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={mode === 'signup' ? 6 : 1}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === 'signup' ? 'At least 6 characters' : 'Your password'}
              className="w-full rounded-md border border-pitch-700 bg-pitch-950 px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-turf-500 focus:outline-none focus:ring-1 focus:ring-turf-500"
            />
          </div>

          {error && (
            <p role="alert" className="text-xs text-red-400">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-md bg-turf-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-turf-500 focus:outline-none focus:ring-2 focus:ring-turf-400 disabled:opacity-60"
          >
            {loading ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create fan account'}
          </button>
        </form>
      </div>
    </div>
  );
}
