import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api } from '../api';
import { Button, ErrorText, Field, input } from '../ui';

export default function PasswordRecovery({ reset = false }: { reset?: boolean }) {
  const [token] = useState(() => {
    if (!reset) return '';
    const value = new URLSearchParams(location.hash.slice(1)).get('token') ?? '';
    return value;
  });
  useEffect(() => { if (reset) history.replaceState(history.state, '', location.pathname); }, [reset]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(''); setMessage('');
    const data = new FormData(event.currentTarget);
    if (reset && data.get('password') !== data.get('confirmation')) { setError('As senhas não coincidem.'); return; }
    setBusy(true);
    try {
      const result = await api<{ message: string }>(reset ? '/auth/reset-password' : '/auth/forgot-password', { method: 'POST', json: reset ? { token, password: String(data.get('password')) } : { email: String(data.get('email')).trim() } });
      setMessage(result.message); setDone(true);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  const valid = !reset || /^[a-f0-9]{64}$/.test(token);
  return <main className="grid min-h-screen place-items-center bg-white p-6 text-ink">
    <section className="w-full max-w-md">
      <b>TI Prefeitura</b>
      <h1 className="mb-3 mt-8 text-3xl font-medium">{reset ? 'Definir nova senha' : 'Esqueci minha senha'}</h1>
      <p className="mb-6 text-muted">{reset ? 'Escolha uma nova senha para voltar a acessar sua conta.' : 'Informe seu e-mail cadastrado. Enviaremos um link para você redefinir a senha.'}</p>
      {!valid ? <p role="alert">O link está incompleto. <Link to="/esqueci-senha" className="underline">Solicite um novo link</Link>.</p> : !done && <form onSubmit={submit} className="grid gap-5">
        {reset ? <>
          <Field label="Nova senha"><input name="password" type="password" autoComplete="new-password" required minLength={8} maxLength={128} className={input} /></Field>
          <Field label="Confirme a nova senha"><input name="confirmation" type="password" autoComplete="new-password" required minLength={8} maxLength={128} className={input} /></Field>
        </> : <Field label="E-mail"><input name="email" type="email" autoComplete="email" required maxLength={254} className={input} /></Field>}
        <ErrorText>{error}</ErrorText>
        <Button variant="primary" disabled={busy}>{busy ? 'Enviando…' : reset ? 'Salvar nova senha' : 'Enviar link de recuperação'}</Button>
      </form>}
      {message && <p role="status" className="my-5">{message}</p>}
      {done && !reset && <p className="my-4 text-sm text-muted">Confira também a pasta de spam. O link vale por 30 minutos; apenas o link mais recente funciona.</p>}
      <Link to="/login" className="mt-6 inline-block underline underline-offset-4">Voltar para entrar</Link>
    </section>
  </main>;
}
