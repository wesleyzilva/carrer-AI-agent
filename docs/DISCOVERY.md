# Descoberta de vagas

Código em `packages/discovery`, fontes e boards em `packages/config/src/discovery.ts`. Só APIs públicas, dentro dos termos de cada fonte: nada de scraping nem de navegador para descobrir vagas.

## Fontes

| Fonte | Como lê | Teto por dia | Termos que o código respeita |
|---|---|---|---|
| Himalayas | busca por palavra-chave (`DISCOVERY_QUERIES`) | 30 requisições | candidatura pelo link do Himalayas; crédito à fonte |
| Remotive | uma chamada traz todas as vagas | 4 requisições | link para a vaga no Remotive; crédito; vagas com 24 h de atraso |
| Remote OK | uma chamada traz todas as vagas | 2 requisições | link para a vaga no Remote OK; crédito |
| Carreiras (Greenhouse, Lever, Ashby, SmartRecruiters, Workable) | uma chamada por board (`ATS_BOARDS`) | 100 por ATS | candidatura no site da empresa |
| Carreiras (BambooHR, Workday) | uma chamada por board; só com `--source bamboohr,workday` | 50 por ATS | sem API documentada: confira os termos antes. Workday lista só as 20 vagas mais novas por board (use `workday.searchText`) |

O teto conta todas as execuções do dia, inclusive `--dry-run`: cada busca grava um evento `discovery.fetch` com o número de requisições.

Formatos de SmartRecruiters, Workable, BambooHR e Workday foram montados da documentação e **não foram conferidos ao vivo**: rode `pnpm career boards` e corrija o adaptador se a resposta vier diferente.

Ficaram de fora por enquanto: We Work Remotely (os termos da API proíbem guardar os dados), LinkedIn, Indeed e Wellfound (sem API para candidato: entram pelos alertas por e-mail, próxima etapa).

## O caminho de uma vaga

1. A fonte devolve as vagas; cada uma vira `DiscoveredJob` (título, empresa, link, local, salário e tipo de contratação como a fonte informa).
2. Filtro de cargo: só passa título que casa com um cluster de `config/roles.ts` (IA aplicada, programas, tecnologia, agile, produto, dados, cloud, observabilidade).
3. Elegibilidade estruturada: se a fonte diz que a vaga não aceita quem trabalha do Brasil (país restrito no Himalayas ou no Remotive, presencial fora do Brasil no Lever ou no Ashby), a vaga é bloqueada.
4. Guardrails (`docs/GUARDRAILS.md`): `block` não é salvo; `ok` e `review` seguem.
5. Score e gravação (`enrichJob`, `upsertJob`): a mesma vaga vinda de duas fontes entra uma vez.

Salário e tipo de contratação ficam no topo da descrição salva (`Salary: USD 60-80 per hour`, `Employment type: Contract`), para os guardrails relerem a vaga depois.

## Comandos

```bash
pnpm career discover                       # todas as fontes
pnpm career discover --source himalayas,ats --dry-run
pnpm career sources                        # registro de fontes: api, manual, rede de talento, fora
pnpm career sources --status network       # só as redes de talento
pnpm career boards                         # confere os boards de carreira
pnpm career boards --ats workable --token <token> --raw             # teste avulso de um board novo (--raw mostra a resposta crua)
pnpm career boards --ats workday --token <tenant> --dc 5 --site <site> --raw
pnpm career digest                         # resumo das vagas do dia (nota, guardrails, salário, fonte)
pnpm career digest --days 7 --limit 40
```

## Job diário (Windows)

`scripts/daily.ps1` roda `discover` e `digest` e grava o resultado em `data/logs/daily-AAAA-MM-DD.log`. Para agendar todo dia às 07:41, na pasta do projeto:

```powershell
schtasks /Create /SC DAILY /ST 07:41 /TN "CareerAI diario" /TR "powershell -NoProfile -ExecutionPolicy Bypass -File `"$PWD\scripts\daily.ps1`""
```

O computador precisa estar ligado no horário. O job não envia nada: a candidatura continua com você (`pnpm career guard <id>`, `pnpm career apply <id>`).

## Acrescentar empresas

Adicione o board em `ATS_BOARDS` (`config/discovery.ts`) e confira com `pnpm career boards`. O nome do board é o final do endereço de carreiras: `boards.greenhouse.io/<board>`, `jobs.lever.co/<board>` ou `jobs.ashbyhq.com/<board>`.

## Registro de fontes e redes de talento

`packages/config/src/registry.ts` (`SOURCE_REGISTRY`) diz como cada fonte é tratada:

- `api`: entra no `discover`. `api_unofficial`: só por nome.
- `manual`: sem API pública (iCIMS, Jobvite, Braintrust e a maioria das páginas de carreira LATAM). Não é varrida; entra por alerta por e-mail ou à mão.
- `network` (Turing, Toptal, Arc, Andela, BairesDev, Revelo e outras): redes de talento com triagem própria. Cadastro único, depois só acompanhar o status. Mesmo ritmo do LinkedIn (`NETWORK_LIMITS`): uma por vez, até 5 por dia, pausa aleatória de 4 a 8 min. Criar conta e aceitar termos continuam com você.
- `excluded`: We Work Remotely (termos proíbem guardar os dados) e Apply Job AI (é software, não fonte de vagas).

Empresas nesses ATS: descubra o token no endereço de carreiras, acrescente em `ATS_BOARDS` (Workday precisa de `workday: { dc, site }`) e confira com `pnpm career boards`.
