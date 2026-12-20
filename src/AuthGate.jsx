import React, { useEffect, useState } from 'react';
import { isConfigured, supabase } from './supabase';
import './auth-gate.css';
import { VerificationContext } from './verification-context';

const UNIVERSITY = 'University of Ibadan';
const BUCKET = 'student-id-documents';
const MAX_FILE_SIZE = 5 * 1024 * 1024;

function PasswordInput({ label, value, onChange, autoComplete }) {
  const [visible, setVisible] = useState(false);
  return (
    <label className="auth-password-field">
      {label}
      <span className="auth-password-control">
        <input
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={onChange}
          autoComplete={autoComplete}
          minLength={8}
          required
        />
        <button
          type="button"
          className="auth-password-toggle"
          aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          aria-pressed={visible}
          onClick={() => setVisible((current) => !current)}
        >
          <span aria-hidden="true">👁</span>
          <span>{visible ? 'Hide' : 'Show'}</span>
        </button>
      </span>
    </label>
  );
}

export default function AuthGate({ children }) {
  const [phase, setPhase] = useState(isConfigured ? 'loading' : 'unconfigured');
  const [authMode, setAuthMode] = useState('signup');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [cooldownUntil, setCooldownUntil] = useState(() =>
    Number(localStorage.getItem('needly_email_cooldown_until')) || 0,
  );
  const [clock, setClock] = useState(Date.now());
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [user, setUser] = useState(null);
  const [request, setRequest] = useState(null);
  const emailCooldownSeconds = Math.max(0, Math.ceil((cooldownUntil - clock) / 1000));

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  function startEmailCooldown(seconds = 60) {
    const until = Date.now() + seconds * 1000;
    localStorage.setItem('needly_email_cooldown_until', String(until));
    setCooldownUntil(until);
  }

  useEffect(() => {
    if (!isConfigured) return undefined;

    let active = true;
    // Who is already loaded. Coming back to the tab re-fires sign-in; for the same person we
    // refresh quietly in the background instead of blanking the app with "Checking your account".
    let loadedId = null;
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const queryParams = new URLSearchParams(window.location.search);
    let recoveryRedirect =
      hashParams.get('type') === 'recovery' ||
      queryParams.get('type') === 'recovery';
    if (recoveryRedirect) {
      setPhase('recovery');
    }

    async function loadAccount(session) {
      if (!session?.user?.email_confirmed_at) {
        loadedId = null;
        localStorage.removeItem('needly_user');
    localStorage.removeItem('needly_page');
    localStorage.removeItem('needly_chat');
        setUser(null);
        setRequest(null);
        setPhase('signed-out');
        return;
      }

      const authUser = session.user;
      const silent = loadedId === authUser.id;
      if (!silent) setPhase('loading');
      const { data: existing, error: profileError } = await supabase
        .from('profiles')
        .select('id, full_name, university, verification_status')
        .eq('id', authUser.id)
        .maybeSingle();

      if (profileError) {
        if (active) {
          setError(profileError.message);
          if (!silent) setPhase('error');
        }
        return;
      }

      let profile = existing;
      if (!profile) {
        const { data, error: insertError } = await supabase
          .from('profiles')
          .insert({
            id: authUser.id,
            full_name: authUser.user_metadata?.full_name || 'Student',
            university: UNIVERSITY,
            verification_status: 'pending',
          })
          .select('id, full_name, university, verification_status')
          .single();

        if (insertError) {
          if (active) {
            setError(insertError.message);
            if (!silent) setPhase('error');
          }
          return;
        }
        profile = data;
      }

      const { data: requests, error: requestError } = await supabase
        .from('verification_requests')
        .select('id, status, review_note, submitted_at')
        .eq('user_id', authUser.id)
        .order('submitted_at', { ascending: false })
        .limit(1);

      if (requestError) {
        if (active) {
          setError(requestError.message);
          if (!silent) setPhase('error');
        }
        return;
      }

      if (!active) return;
      const account = {
        id: profile.id,
        name: profile.full_name,
        university: profile.university,
        verified: profile.verification_status === 'verified',
        verification_status: profile.verification_status,
      };
      loadedId = authUser.id;
      localStorage.setItem('needly_user', JSON.stringify(account));
      setUser(account);
      setRequest(requests?.[0] || null);
      setPhase(profile.verification_status === 'verified' ? 'approved' : 'review');
      setError('');
    }

    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        recoveryRedirect = true;
        setPhase('recovery');
        setError('');
        setMessage('');
        return;
      }
      if (event === 'TOKEN_REFRESHED') return;
      if (!recoveryRedirect) {
        window.setTimeout(() => loadAccount(session), 0);
      }
    });
    supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (sessionError) {
        setError(sessionError.message);
        setPhase('error');
      } else if (!recoveryRedirect) {
        loadAccount(data.session);
      }
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  async function submitAuth(event) {
    event.preventDefault();
    setError('');
    setMessage('');

    if (authMode === 'signup' && emailCooldownSeconds > 0) {
      setError(`Please wait ${emailCooldownSeconds} seconds before requesting another confirmation email.`);
      return;
    }

    const domain = import.meta.env.VITE_UI_EMAIL_DOMAIN?.trim().toLowerCase().replace(/^@/, '');
    const normalizedEmail = email.trim().toLowerCase();
    if (!domain) {
      setError('Set the approved University of Ibadan email domain in .env before enabling sign-in.');
      return;
    }
    if (!normalizedEmail.endsWith(`@${domain}`)) {
      setError(`Use your University of Ibadan email address ending in @${domain}.`);
      return;
    }
    if (authMode === 'signup' && !name.trim()) {
      setError('Enter your full name.');
      return;
    }
    if (password.length < 8) {
      setError('Your password must be at least 8 characters.');
      return;
    }
    if (authMode === 'signup' && password !== confirmPassword) {
      setError('The passwords do not match.');
      return;
    }

    setBusy(true);
    let result;
    if (authMode === 'signup') {
      result = await supabase.auth.signUp({
        email: normalizedEmail,
        password,
        options: {
          emailRedirectTo: window.location.origin,
          data: { full_name: name.trim(), university: UNIVERSITY },
        },
      });
    } else {
      result = await supabase.auth.signInWithPassword({
        email: normalizedEmail,
        password,
      });
    }
    setBusy(false);

    if (result.error) {
      if (authMode === 'signup' && /rate limit|too many|security purposes/i.test(result.error.message)) {
        startEmailCooldown(60);
        setError(`${result.error.message} Please wait at least 60 seconds before trying again.`);
        return;
      }
      const invalidLogin = /invalid login|invalid credentials/i.test(result.error.message);
      setError(
        authMode === 'signin' && invalidLogin
          ? 'Email or password is incorrect. Create an account first if you have not signed up.'
          : result.error.message,
      );
      return;
    }

    if (authMode === 'signup') {
      startEmailCooldown(60);
      setPassword('');
      setConfirmPassword('');
      setMessage('Account created. Check your university inbox and confirm your email before signing in.');
    }
  }

  async function resetPassword() {
    setError('');
    setMessage('');
    if (emailCooldownSeconds > 0) {
      setError(`Please wait ${emailCooldownSeconds} seconds before requesting another email.`);
      return;
    }
    const domain = import.meta.env.VITE_UI_EMAIL_DOMAIN?.trim().toLowerCase().replace(/^@/, '');
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail.endsWith(`@${domain}`)) {
      setError(`Enter your University of Ibadan email ending in @${domain}.`);
      return;
    }
    setBusy(true);
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
      redirectTo: `${window.location.origin}/`,
    });
    setBusy(false);
    if (resetError) {
      if (/rate limit|too many|security purposes/i.test(resetError.message)) {
        startEmailCooldown(60);
        setError(`${resetError.message} Please wait at least 60 seconds before trying again.`);
      } else {
        setError(resetError.message);
      }
    } else {
      startEmailCooldown(60);
      setMessage('Password reset instructions have been sent to your university email. Check your inbox and spam folder.');
    }
  }

  async function submitId(event) {
    event.preventDefault();
    const file = event.currentTarget.elements.idCard.files?.[0];
    setError('');
    if (!file) return setError('Choose a student ID image or PDF to submit.');
    if (!['image/jpeg', 'image/png', 'application/pdf'].includes(file.type)) {
      return setError('Use a JPG, PNG, or PDF file.');
    }
    if (file.size > MAX_FILE_SIZE) return setError('The file must be 5 MB or smaller.');
    if (!user?.id) return setError('Your sign-in session is missing. Please sign in again.');

    setBusy(true);
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const path = `${user.id}/${crypto.randomUUID()}-${safeName}`;
    const { error: uploadError } = await supabase.storage.from(BUCKET).upload(path, file, {
      contentType: file.type,
      upsert: false,
    });

    if (uploadError) {
      setBusy(false);
      return setError(uploadError.message);
    }

    const { data, error: requestError } = await supabase
      .from('verification_requests')
      .insert({ user_id: user.id, storage_path: path })
      .select('id, status, review_note, submitted_at')
      .single();

    if (requestError) {
      await supabase.storage.from(BUCKET).remove([path]);
      setBusy(false);
      return setError(requestError.message);
    }

    setRequest(data);
    setBusy(false);
  }

  async function updatePassword(event) {
    event.preventDefault();
    setError('');
    setMessage('');
    if (password.length < 8) {
      setError('Your new password must be at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('The passwords do not match.');
      return;
    }
    setBusy(true);
    const { error: updateError } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (updateError) {
      setError(updateError.message);
      return;
    }
    setPassword('');
    setConfirmPassword('');
    setMessage('Password updated. Signing you into Needly…');
    const { data } = await supabase.auth.getSession();
    window.setTimeout(() => {
      if (data.session) loadAccount(data.session);
    }, 300);
  }

  async function signOut() {
    await supabase.auth.signOut();
    localStorage.removeItem('needly_user');
    setUser(null);
    setRequest(null);
    setPhase('signed-out');
  }

  async function checkReviewStatus() {
    if (!user?.id) return;
    setBusy(true);
    setError('');
    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('id, full_name, university, verification_status')
      .eq('id', user.id)
      .single();
    if (profileError) {
      setError(profileError.message);
      setBusy(false);
      return;
    }
    const { data: requests, error: requestError } = await supabase
      .from('verification_requests')
      .select('id, status, review_note, submitted_at')
      .eq('user_id', user.id)
      .order('submitted_at', { ascending: false })
      .limit(1);
    setBusy(false);
    if (requestError) {
      setError(requestError.message);
      return;
    }
    const account = {
      id: profile.id,
      name: profile.full_name,
      university: profile.university,
      verified: profile.verification_status === 'verified',
      verification_status: profile.verification_status,
    };
    setUser(account);
    setRequest(requests?.[0] || null);
    localStorage.setItem('needly_user', JSON.stringify(account));
    if (account.verified) setPhase('approved');
  }

  if (phase === 'approved') return children;

  if (phase === 'review') {
    return (
      <>
        <div className="review-banner">
          <div>
            <b>{request?.status === 'rejected' ? 'ID review rejected' : 'Verification pending'}</b>
            <span>
              {request?.status === 'rejected'
                ? 'Browse freely, but you need approval before posting or chatting. Resubmit a clearer photo; reviews take up to 24 hours.'
                : request?.status === 'pending'
                  ? 'Browse freely while your ID is reviewed. Verification takes up to 24 hours, then posting and chatting unlock.'
                  : 'Browse freely. Submit your student ID to unlock posting and chatting. Verification takes up to 24 hours.'}
            </span>
          </div>
          {!request && (
            <form onSubmit={submitId} className="review-upload">
              <input name="idCard" type="file" accept="image/jpeg,image/png,application/pdf" required />
              <button type="submit" disabled={busy}>{busy ? 'Submitting…' : 'Submit ID'}</button>
            </form>
          )}
          {request?.status === 'rejected' && (
            <form onSubmit={submitId} className="review-upload">
              <input name="idCard" type="file" accept="image/jpeg,image/png,application/pdf" required />
              <button type="submit" disabled={busy}>{busy ? 'Resubmitting…' : 'Resubmit ID'}</button>
            </form>
          )}
          {request?.status === 'pending' && (
            <button type="button" className="review-check" onClick={checkReviewStatus} disabled={busy}>{busy ? 'Checking…' : 'Check status'}</button>
          )}
          <button type="button" className="review-signout" onClick={signOut}>Sign out</button>
        </div>
        <VerificationContext.Provider value={{ requestStatus: request?.status || 'none', checkStatus: checkReviewStatus, busy }}>
          {children}
        </VerificationContext.Provider>
      </>
    );
  }

  return (
    <main className="auth-shell">
      <section className="auth-panel">
        <div className="auth-brand">Needly</div>
        <p className="auth-eyebrow">UNIVERSITY OF IBADAN</p>
        {phase === 'loading' && <h1>Checking your account…</h1>}
        {phase === 'unconfigured' && (
          <>
            <h1>Connect Needly sign-in</h1>
            <p>Add your Supabase project URL, anon key, and approved UI email domain to the local environment before enabling real accounts.</p>
          </>
        )}
        {phase === 'recovery' && (
          <>
            <h1>Choose a new password.</h1>
            <p>Enter and confirm a password with at least 8 characters.</p>
            <form onSubmit={updatePassword} className="auth-form">
              <PasswordInput label="New password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" />
              <PasswordInput label="Confirm password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" />
              {error && <p className="auth-error" role="alert">{error}</p>}
              {message && <p className="auth-message" role="status">{message}</p>}
              <button className="auth-primary" type="submit" disabled={busy}>{busy ? 'Updating…' : 'Update password'}</button>
            </form>
          </>
        )}
        {phase === 'signed-out' && (
          <>
            <h1>{authMode === 'signup' ? 'Create your Needly account.' : 'Welcome back to Needly.'}</h1>
            <p>{authMode === 'signup' ? 'Create an account with your University of Ibadan email. Confirm the email, then submit your student ID for manual review (takes up to 24 hours).' : 'Sign in with the University of Ibadan email you used to create your Needly account.'}</p>
            <div className="auth-modes" role="tablist" aria-label="Account access">
              <button type="button" role="tab" aria-selected={authMode === 'signup'} className={authMode === 'signup' ? 'auth-mode auth-mode-active' : 'auth-mode'} onClick={() => { setAuthMode('signup'); setError(''); setMessage(''); }}>Create account</button>
              <button type="button" role="tab" aria-selected={authMode === 'signin'} className={authMode === 'signin' ? 'auth-mode auth-mode-active' : 'auth-mode'} onClick={() => { setAuthMode('signin'); setError(''); setMessage(''); }}>Sign in</button>
            </div>
            <form onSubmit={submitAuth} className="auth-form">
              {authMode === 'signup' && <label>Full name<input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" required /></label>}
              <label>University email<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required /></label>
              <PasswordInput label="Password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'} />
              {authMode === 'signup' && <PasswordInput label="Confirm password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" />}
              {error && <p className="auth-error" role="alert">{error}</p>}
              {message && <p className="auth-message" role="status">{message}</p>}
              <button className="auth-primary" type="submit" disabled={busy || (authMode === 'signup' && emailCooldownSeconds > 0)}>{busy ? 'Please wait…' : authMode === 'signup' && emailCooldownSeconds > 0 ? `Try again in ${emailCooldownSeconds}s` : authMode === 'signup' ? 'Create account' : 'Sign in'}</button>
              {authMode === 'signin' && <button type="button" className="auth-text-button" onClick={resetPassword} disabled={busy || emailCooldownSeconds > 0}>{emailCooldownSeconds > 0 ? `Try again in ${emailCooldownSeconds}s` : 'Forgot password?'}</button>}
            </form>
          </>
        )}
        {phase === 'review' && (
          <>
            <h1>Student verification</h1>
            <p>Signed in as {user?.name}. Needly requires a confirmed university email and a manual student-ID review before marketplace access.</p>
            {!request && (
              <form onSubmit={submitId} className="auth-form">
                <label>Student ID card<input name="idCard" type="file" accept="image/jpeg,image/png,application/pdf" required /></label>
                <p className="auth-note">JPG, PNG, or PDF up to 5 MB. Verification takes up to 24 hours. Only the review process should access this private file.</p>
                {error && <p className="auth-error" role="alert">{error}</p>}
                <button className="auth-primary" type="submit" disabled={busy}>{busy ? 'Submitting…' : 'Submit ID for review'}</button>
              </form>
            )}
            {request?.status === 'pending' && (
              <>
                <p className="auth-message" role="status">Your ID is submitted and waiting for manual review, which takes up to 24 hours. Marketplace access will unlock after approval.</p>
                {error && <p className="auth-error" role="alert">{error}</p>}
                <button className="auth-secondary" onClick={checkReviewStatus} disabled={busy}>{busy ? 'Checking…' : 'Check review status'}</button>
              </>
            )}
            {request?.status === 'rejected' && (
              <>
                <p className="auth-error">The ID review was not approved. {request.review_note || 'Submit a clearer image or contact support.'}</p>
                <form onSubmit={submitId} className="auth-form">
                  <label>Upload another ID image<input name="idCard" type="file" accept="image/jpeg,image/png,application/pdf" required /></label>
                  {error && <p className="auth-error" role="alert">{error}</p>}
                  <button className="auth-primary" type="submit" disabled={busy}>{busy ? 'Submitting…' : 'Resubmit ID'}</button>
                </form>
              </>
            )}
            <button className="auth-secondary" onClick={signOut}>Sign out</button>
          </>
        )}
        {phase === 'error' && (
          <>
            <h1>We could not load your account.</h1>
            <p className="auth-error" role="alert">{error}</p>
            <button className="auth-secondary" onClick={signOut}>Sign out and try again</button>
          </>
        )}
      </section>
    </main>
  );
}