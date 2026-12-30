# Divisão de gastos

App para dividir os gastos de uma viagem entre amigos. Cada pessoa entra pelo próprio link, sem cadastro.

- `src/calculo.ts`: divisão da conta e menor número de Pix (com testes).
- `src/main.ts`: telas. `src/dados.ts`: Supabase e tempo real.
- `supabase/migrations`: banco. O navegador só chama funções, que exigem o código da pessoa.

Cada pessoa só altera o que é seu (contas que pagou, a própria parte, Pix que fez ou recebeu). Quem é `admin` altera tudo e vê os códigos. Nunca publique um código.

`npm install`, `npm run dev`, `npm test`. Cada push na `main` publica no GitHub Pages.
