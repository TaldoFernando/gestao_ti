import { useEffect, useState, type FormEvent } from 'react';
import { api, type Tenant } from '../api';
import { Button, ErrorText, Field, input } from '../ui';

type TenantRow = Tenant & { createdAt: string };
type CreatedTenant = Tenant & { administrator: { name: string; email: string } };

export default function PlatformTenants() {
  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [created, setCreated] = useState<CreatedTenant | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      setTenants(await api<TenantRow[]>('/tenants'));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formElement = e.currentTarget;
    const form = Object.fromEntries(new FormData(formElement));
    setBusy(true);
    setError('');
    try {
      const tenant = await api<CreatedTenant>('/tenants', { method: 'POST', json: form });
      setCreated(tenant);
      formElement.reset();
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-10">
      <header className="border-b border-ink pb-6">
        <h1 className="text-4xl font-medium tracking-tight">Prefeituras</h1>
        <p className="mt-2 text-muted">Cada prefeitura terá usuários, setores, equipamentos e chamados isolados.</p>
      </header>

      <section>
        <h2 className="text-2xl font-medium tracking-tight">Cadastrar prefeitura</h2>
        <form onSubmit={submit} className="mt-5 grid max-w-2xl gap-4 sm:grid-cols-2">
          <Field label="Nome da prefeitura">
            <input name="name" required maxLength={100} className={input} />
          </Field>
          <Field label="Identificador da URL (slug)">
            <input name="slug" required pattern="[a-z0-9]+(-[a-z0-9]+)*" maxLength={60} placeholder="ex.: jacarau" className={input} />
          </Field>
          <Field label="Nome do primeiro gestor">
            <input name="adminName" required maxLength={80} className={input} />
          </Field>
          <Field label="E-mail de acesso do gestor">
            <input name="adminEmail" type="email" required className={input} />
          </Field>
          <Field label="Senha inicial (mínimo 12 caracteres)">
            <input name="adminPassword" type="password" required minLength={12} autoComplete="new-password" className={input} />
          </Field>
          <div className="flex items-end">
            <Button variant="primary" disabled={busy}>{busy ? 'Cadastrando…' : 'Criar prefeitura'}</Button>
          </div>
          <div className="sm:col-span-2"><ErrorText>{error}</ErrorText></div>
        </form>

        {created && (
          <p className="mt-5 border-l-2 border-ink pl-4 text-sm">
            Prefeitura cadastrada. Portal público:{' '}
            <a className="underline underline-offset-4" href={`/p/${created.slug}/abrir-chamado`}>
              {window.location.origin}/p/{created.slug}/abrir-chamado
            </a>
            <br />Acesso inicial do gestor: {created.administrator.email}
          </p>
        )}
      </section>

      <section>
        <h2 className="text-2xl font-medium tracking-tight">Prefeituras cadastradas</h2>
        {tenants.length ? (
          <ul className="mt-4">
            {tenants.map((tenant) => (
              <li key={tenant.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-4">
                <div>
                  <p className="font-medium">{tenant.name}</p>
                  <p className="text-sm text-muted">/{tenant.slug} · {tenant._count?.users ?? 0} usuário(s)</p>
                </div>
                <a className="text-sm underline underline-offset-4" href={`/p/${tenant.slug}/abrir-chamado`}>
                  Abrir portal público
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-4 text-muted">Nenhuma prefeitura cadastrada.</p>
        )}
      </section>
    </div>
  );
}
