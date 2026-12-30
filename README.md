# Divisão de gastos

App para dividir os gastos de uma viagem entre amigos. Abre no celular pelo link do grupo, sem cadastro.

- `src/calculo.ts`: divisão da conta e menor número de Pix (com testes).
- `src/main.ts`: telas. `src/dados.ts`: Supabase e tempo real.
- `supabase/migrations`: banco. O navegador só chama funções, que exigem o código do grupo.

Quem tem o link do grupo (`#codigo`) vê e altera tudo. Não publique o link.

`npm install`, `npm run dev`, `npm test`. Cada push na `main` publica no GitHub Pages.
