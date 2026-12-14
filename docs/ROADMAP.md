# Roadmap

Cada fase só começa após consulta ao Context7 das libs envolvidas.

## Fase 0: Fundação ✅
- Monorepo pnpm, TypeScript estrito, Vitest.
- `packages/config` com perfil, empresas, indústrias, skills, pesos, personas, fontes.
- `packages/logger` (JSON estruturado).

## Fase 1: Núcleo determinístico ✅
- `packages/core`: hash de vaga/candidatura, idioma, senioridade, salário/moeda, work model, indústria, score, decisão, persona.
- 35 testes Vitest (PT e EN). Zero IA.

## Fase 2: Persistência ✅
- Drizzle + SQLite (schema idempotente em `migrate.ts`; `drizzle-kit` para evoluções).
- Dedupe por URL normalizada e por hash; `job_sources` liga uma vaga a várias fontes.
- Proteções de candidatura: `application_hash`, candidatura por vaga, status.
- Cache de IA (`generated_docs`), banco de respostas (`answers`), eventos.

## Fase 2.5: CLI ✅
- `pnpm career`: doctor, ingest, score, list, show, status, cover-letter, answer, approve-answer, answers, apply, stats.

## Fase 2.6: Navegador base ✅
- `@career/browser`: sessão persistente por site, comportamento humano, detecção de bloqueio, credenciais via `.env`.
- Adaptadores Gupy, LinkedIn, Indeed, Glassdoor: `login`, `signup` (sempre para em verificação humana), `syncProfile` (diff + correção).
- Timeline: `runs` + `run_events` só com marcos/bloqueios/erros; CLI `runs`, `timeline`.
- ⬜ Validar seletores em execução real (DRY_RUN) em cada site.

## Fase 3: Discovery (parcial ✅)
- ✅ APIs públicas, dentro dos termos de cada fonte: Himalayas, Remotive, Remote OK e carreiras via Greenhouse, Lever e Ashby (`docs/DISCOVERY.md`).
- ✅ Filtro de cargo-alvo, elegibilidade estruturada, guardrails antes de salvar, teto diário por fonte.
- ✅ CLI `discover`, `boards`, `digest`; job diário no Windows (`scripts/daily.ps1`).
- ⬜ Alertas por e-mail (LinkedIn, Indeed, Wellfound) lidos do Gmail.
- ⬜ Nota de evidência do #askToTPM (portfolio) somada ao score.
- Sem navegador para descobrir vagas: os termos de LinkedIn, Indeed e Glassdoor proíbem.
- Descoberta de empresas e tendências.

## Fase 4: IA local (parcial ✅)
- ✅ Ollama: cover letter e respostas livres com persona, idioma da vaga, cache por `input_hash`, guard anti-alucinação.
- ✅ Motor de respostas rules-first (perfil → banco → opções → Ollama → humano).
- ⬜ LanceDB: similaridade aproximada no banco de respostas (`nomic-embed-text`).
- ⬜ CV adaptado por persona, sempre no formato Harvard Resume do portfolio, e simulação de entrevista.

## Fase 4.5: Relacionamento com recrutadores ✅
Especificação em `docs/OUTREACH.md`.
- ✅ `@career/outreach`: mensagem em blocos EN/PT versionados, "não repetir o que já foi dito", cadência, limite de caracteres, conferência com o guard do perfil.
- ✅ Ledger no SQLite (`recruiters`, `recruiter_touches`) e `pnpm career recruiter ...`.
- ✅ Importação do export oficial do LinkedIn (`messages.csv`, `Connections.csv`); sem navegador e sem ler a caixa de entrada.
- ✅ Link do portfolio com UTM por recrutador (id opaco) para o GA4.
- ⬜ Confirmar os números de liderança (30+ pessoas e 4 squads × 35+ e 5) e liberar o bloco `lideranca`.
- ⬜ Gancho sobre a vaga/empresa escrito pelo Ollama, com `guardGeneratedText` (hoje o `--hook` é texto seu).
- ⬜ Alertas de recrutadores por e-mail (Gmail) alimentando o ledger.

## Fase 5: Dashboard
- Next.js 15: KPIs, funil, vagas, empresas, tendências, entrevistas.

## Fase 6: Aplicação assistida → automática
Especificação completa em `docs/AUTO_APPLY.md`.
- 6a: motor de campos (perfil → banco de respostas → opções → Ollama → humano) + `DRY_RUN` em Gupy e LinkedIn Easy Apply.
- 6b: `ASSISTED` em LinkedIn, Indeed e Gupy; adaptador Glassdoor (descoberta + handoff ao ATS).
- 6c: adaptadores ATS genéricos (Greenhouse, Lever, Ashby, Workable) para P0 internacional.
- 6d: `AUTO` para score >= 85 com limites diários, após validação por site.
- Fila serial, revisão manual (70–84), tracking de entrevistas e ofertas.

## Fase 7: Inteligência de carreira
- Tendências de mercado/salário, crescimento de empresas, insights, MCP server expondo o agente.
