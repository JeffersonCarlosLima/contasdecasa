const COLUMNS = ["Lançar e editar as próprias", "Editar as dos outros", "Membros, mês e cadastros"] as const;

const ROLES: { name: string; cells: [string, string, string] }[] = [
  { name: "Dono", cells: ["Sim", "Sim", "Sim, e pode excluir a família"] },
  { name: "Admin", cells: ["Sim", "Sim", "Sim"] },
  { name: "Membro", cells: ["Sim", "Não", "Não"] },
];

const DEPENDENT_TEXT = "Sem login; dono e admin lançam por ele";

export function RoleTable() {
  return (
    <div className="cc-card" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      <h2 className="title">O que cada papel pode fazer</h2>

      {/* Desktop: tabela */}
      <div className="cc-tablebox cc-hide-sm" tabIndex={0} aria-label="Tabela de permissões por papel" style={{ boxShadow: "none" }}>
        <table className="cc-table" style={{ minWidth: "520px" }}>
          <thead>
            <tr>
              <th scope="col">Papel</th>
              {COLUMNS.map((c) => (
                <th key={c} scope="col">{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ROLES.map((r) => (
              <tr key={r.name}>
                <th scope="row" style={{ fontWeight: 600 }}>{r.name}</th>
                {r.cells.map((cell, i) => (
                  <td key={i}>{cell}</td>
                ))}
              </tr>
            ))}
            <tr>
              <th scope="row" style={{ fontWeight: 600 }}>Dependente</th>
              <td colSpan={3} className="cc-muted">{DEPENDENT_TEXT}</td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Celular: um bloco por papel, sem rolagem lateral (nada fica cortado) */}
      <div className="cc-only-sm cc-roles">
        {ROLES.map((r) => (
          <section key={r.name} className="cc-roles__item" aria-label={r.name}>
            <h3 className="label">{r.name}</h3>
            <dl className="cc-roles__list">
              {COLUMNS.map((c, i) => (
                <div key={c} className="cc-roles__row">
                  <dt className="caption cc-muted">{c}</dt>
                  <dd>{r.cells[i]}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
        <section className="cc-roles__item" aria-label="Dependente">
          <h3 className="label">Dependente</h3>
          <p className="body cc-muted" style={{ margin: 0 }}>{DEPENDENT_TEXT}</p>
        </section>
      </div>
    </div>
  );
}
