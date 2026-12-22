'use client';
import { useClientScope } from '../ClientContext';
import { Save, field, form } from './common';
export default function NewContact({ company, done }: { company?: string; done: () => void }) {
  const { clients, selectedClientId } = useClientScope();
  return (
    <Save
      label="Adicionar contato"
      done="Contato adicionado."
      submit={async (f) => {
        const res = await fetch('/api/leads', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            createOnly: true,
            clientId: selectedClientId || form(f, 'client'),
            companyId: company,
            company: form(f, 'company'),
            cnpj: form(f, 'cnpj'),
            email: form(f, 'email'),
            roleTitle: form(f, 'role'),
            firstName: form(f, 'name'),
          }),
        });
        if (!res.ok) throw Error((await res.json()).error || 'Confira os dados do contato.');
        done();
      }}
    >
      {!selectedClientId && (
        <label className="block">
          Cliente
          <select className={field} required name="client">
            <option value="">Escolha o cliente</option>
            {clients.filter((c) => c.status === 'active').map((c) => (
              <option value={c.id} key={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="block">
        E-mail
        <input required className={field} type="email" name="email" />
      </label>
      <div className="grid sm:grid-cols-2 gap-3">
        <label>
          Nome
          <input className={field} name="name" />
        </label>
        <label>
          Cargo
          <input className={field} name="role" required={!!company} />
        </label>
      </div>
      {!company && (
        <div className="grid sm:grid-cols-2 gap-3">
          <label>
            Empresa
            <input className={field} name="company" />
          </label>
          <label>
            CNPJ completo (opcional)
            <input className={field} name="cnpj" maxLength={18} />
          </label>
        </div>
      )}
    </Save>
  );
}
