import React, { useEffect, useState } from 'react';
import { isConfigured, supabase } from './supabase';
import './auth-gate.css';

const UNIVERSITY = 'University of Ibadan';
const BUCKET = 'student-id-documents';
const MAX_FILE_SIZE = 5 * 1024 * 1024;

export default function AuthGate({ children }) {
  const [phase, setPhase] = useState(isConfigured ? 'loading' : 'unconfigured');
  const [authMode, setAuthMode] = useState('signup');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [user, setUser] = useState(null);
  const [request, setRequest] = useState(null);

  useEffect(() => {
    if (!isConfigured) return undefined;

    let active = true;
    async function loadAccount(session) {
      if (!session?.user?.email_confirmed_at) {
        localStorage.removeItem('needly_user');
        setUser(null);
        setRequest(null);
        setPhase('signed-out');
        return;
      }

      setPhase('loading');
      const authUser = session.user;
      const { data: existing, error: profileError } = await supabase
        .from('profiles')
        .select('id, full_name, university, verification_status')
        .eq('id', authUser.id)
        .maybeSingle();

      if (profileError) {
        if (active) {
          setError(profileError.message);
          setPhase('error');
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
            setPhase('error');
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
          setPhase('error');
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
      localStorage.setItem('needly_user', JSON.stringify(account));
      setUser(account);
      setRequest(requests?.[0] || null);
      setPhase(profile.verification_status === 'verified' ? 'approved' : 'review');
      setError('');
    }

    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      window.setTimeout(() => loadAccount(session), 0);
    });
    supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (sessionError) {
        setError(sessionError.message);
        setPhase('error');
      } else {
        loadAccount(data.session);
      }
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  async function sendAuthLink(event) {
    event.preventDefault();
    setError('');
    setMessage('');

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

    setBusy(true);
    const { error: signInError } = await supabase.auth.signInWithOtp({
      email: normalizedEmail,
      options: {
        shouldCreateUser: authMode === 'signup',
        emailRedirectTo: window.location.origin,
        ...(authMode === 'signup' && {
          data: { full_name: name.trim(), university: UNIVERSITY },
        }),
      },
    });
    setBusy(false);
    if (signInError) {
      const noAccount = /user not found|email not found|no user/i.test(signInError.message);
      setError(
        authMode === 'signin' && noAccount
          ? 'No Needly account was found for this email. Choose Create account first.'
          : signInError.message,
      );
    } else {
      setMessage(
        authMode === 'signup'
          ? 'Check your university inbox and open the confirmation link to create your account.'
          : 'Check your university inbox and open the sign-in link on this device.',
      );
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
        {phase === 'signed-out' && (
          <>
            <h1>{authMode === 'signup' ? 'Create your Needly account.' : 'Welcome back to Needly.'}</h1>
            <p>{authMode === 'signup' ? 'Create an account with your University of Ibadan email. Confirm the email, then submit your student ID for manual review.' : 'Sign in with the University of Ibadan email you used to create your Needly account.'}</p>
            <div className="auth-modes" role="tablist" aria-label="Account access">
              <button type="button" role="tab" aria-selected={authMode === 'signup'} className={authMode === 'signup' ? 'auth-mode auth-mode-active' : 'auth-mode'} onClick={() => { setAuthMode('signup'); setError(''); setMessage(''); }}>Create account</button>
              <button type="button" role="tab" aria-selected={authMode === 'signin'} className={authMode === 'signin' ? 'auth-mode auth-mode-active' : 'auth-mode'} onClick={() => { setAuthMode('signin'); setError(''); setMessage(''); }}>Sign in</button>
            </div>
            <form onSubmit={sendAuthLink} className="auth-form">
              {authMode === 'signup' && <label>Full name<input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" required /></label>}
              <label>University email<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required /></label>
              {error && <p className="auth-error" role="alert">{error}</p>}
              {message && <p className="auth-message" role="status">{message}</p>}
              <button className="auth-primary" type="submit" disabled={busy}>{busy ? 'Sending link…' : authMode === 'signup' ? 'Send confirmation link' : 'Email me a sign-in link'}</button>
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
                <p className="auth-note">JPG, PNG, or PDF up to 5 MB. Only the review process should access this private file.</p>
                {error && <p className="auth-error" role="alert">{error}</p>}
                <button className="auth-primary" type="submit" disabled={busy}>{busy ? 'Submitting…' : 'Submit ID for review'}</button>
              </form>
            )}
            {request?.status === 'pending' && (
              <>
                <p className="auth-message" role="status">Your ID is submitted and waiting for manual review. Marketplace access will unlock after approval.</p>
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