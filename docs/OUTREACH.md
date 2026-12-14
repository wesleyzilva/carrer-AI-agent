# Relacionamento com recrutadores (LinkedIn)

Objetivo: depois de conectar com um recrutador, manter uma conversa que **vai se acertando**, sem
repetir o que já foi dito e com rastreio do que gerou visita no portfolio.

O wrapper **prepara, confere e registra**. O envio é sempre seu: convite e mensagem no LinkedIn
ficam com a pessoa (`GUARDRAILS.md`). Nada aqui abre o LinkedIn, usa navegador ou lê a caixa de
entrada.

## Como funciona

1. A mensagem é feita de **blocos** versionados em EN e PT (`packages/outreach/src/blocks.ts`):
   `abertura`, `credenciais`, `iniciativas`, `stack`, `founder`, `busca`, `prova`, `fechamento`,
   mais a nota do convite e as molduras (retomada, fecho de follow-up, assinatura).
2. Cada recrutador tem um **ledger** (`recruiters`, `recruiter_touches`): o que você enviou, quando,
   com quais blocos e versões, e quando ele respondeu.
3. `recruiter next` escolhe o próximo toque olhando o ledger:
   - bloco já enviado na versão atual **não** volta; versão nova volta como atualização;
   - 1ª mensagem: abertura, busca, prova e fecho, mais até 2 blocos opcionais que couberem;
   - follow-up: só o que é novo, até 2 blocos por vez, com a saudação "retomando minha mensagem";
   - o que não coube fica adiado para o toque seguinte, não é perdido;
   - sem nada novo, ele diz isso e sugere trazer uma vaga ou esperar a resposta.
4. `recruiter sent` grava o envio. Se você editou o texto, `--text-file` reconhece os blocos no que
   foi de fato enviado.

## Fluxo

```
pnpm career recruiter add --url linkedin.com/in/fulano --name "Fulano de Tal" --company Acme [--lang pt] [--invite]
pnpm career recruiter next 1 [--hook "frase sobre a vaga"] [--kind invite_note|first_message|followup] [--force]
# copie o texto, envie no LinkedIn
pnpm career recruiter sent 1 [--at 2026-12-14] [--text-file enviado.txt]
pnpm career recruiter reply 1 [--at ...] [--status in_conversation]
pnpm career recruiter show 1        # histórico, blocos enviados, próximo passo
pnpm career recruiter list [--status messaged]
pnpm career recruiter status 1 cold
pnpm career recruiter blocks        # blocos, versões e o que está pendente
```

Status: `invite_pending` (convite) → `connected` → `messaged` → `replied` → `in_conversation`,
mais `cold` e `closed`. `sent` e `reply` avançam o status sozinhos; `in_conversation`, `cold` e
`closed` só mudam por comando. Com `--invite`, o primeiro toque é a nota do convite; depois do
aceite, `recruiter status <id> connected`.

## Cadência

| Regra | Padrão | `.env` |
|---|---|---|
| Intervalo entre dois envios sem resposta | 7 dias | `OUTREACH_FOLLOWUP_GAP_DAYS` |
| Follow-ups sem resposta antes de parar | 2, depois `cold` | `OUTREACH_MAX_FOLLOWUPS` |
| Nota do convite | 200 caracteres | `LINKEDIN_NOTE_MAX` (300 no Premium) |
| 1ª mensagem / follow-up | 900 / 700 caracteres | `OUTREACH_FIRST_MAX_CHARS`, `OUTREACH_FOLLOWUP_MAX_CHARS` |

Se o recrutador respondeu depois do seu último envio, não há espera. `--force` ignora cadência,
`cold` e `closed`; **nunca** ignora o que já foi enviado nem libera bloco pendente.

## Conferência antes de colar

Todo rascunho passa por: artefatos de markdown (`**`, `&amp;`), placeholders `{campo}`, headline
fora do padrão ("Agentic Technical Project **Manager**"), número de equipe não confirmado, limite de
caracteres, `guardGeneratedText` (ferramenta, certificação ou anos fora do perfil) e
`outgoingProblems` (política privada do `.env`). Com problemas, o comando mostra "CORRIJA ANTES DE
ENVIAR" e sai com código 1.

## Números de liderança: pendente

O bloco `lideranca` ("4 squads ao mesmo tempo, 30+ engenheiros") está **pendente** e nunca entra no
texto. LinkedIn e a mensagem usam 30+ pessoas e 4 squads; o script do vídeo do portfolio usa 35+ e
5 squads (SAFe PI Planning). Quando houver um número só, ele vai para o ledger de resultados do
portfolio e o bloco muda para `status: "ready"`. Até lá, a conferência também barra esses números
no gancho e em texto editado à mão.

## UTM por recrutador

O link do portfolio leva `utm_source=linkedin&utm_medium=dm&utm_campaign=recruiter&utm_content=r-xxxxxx`
e termina em `#askToTPM`. O `r-xxxxxx` é um id aleatório, sem relação com o nome, então o GA4 mostra
qual conversa gerou visita ou uso do #askToTPM sem expor ninguém. Base do link: `PORTFOLIO_URL`.

## Importar o que você já enviou

1. No LinkedIn: Configurações → Privacidade de dados → Obter uma cópia dos seus dados. Marque
   Mensagens e Conexões.
2. Descompacte em `data/linkedin-export/` (a pasta é ignorada pelo git).
3. `pnpm career recruiter import data/linkedin-export --dry-run`, depois sem `--dry-run`.

Por padrão só entram os recrutadores já cadastrados com `recruiter add`. `--all` importa todo
mundo com quem você trocou mensagem; `--all --recruiters-only` filtra por cargo de recrutamento no
`Connections.csv`. `--me "Seu Nome,Outro Nome"` e `--me-url` dizem quais mensagens são suas.
A importação é idempotente (hash por mensagem), reconhece os blocos pelo texto enviado e deixa o
status coerente (resposta depois da sua mensagem = `replied`).

## Privacidade

- O banco é local (`data/career.db`, ignorado pelo git). Resposta de recrutador guarda **só a data**,
  nunca o texto. Mensagens enviadas guardam o texto, para auditoria.
- O export do LinkedIn tem dados de terceiros: fica em `data/linkedin-export/`, fora do repositório.
- Os testes usam só dados sintéticos.

## O que fica fora desta fase

- Gancho sobre a vaga ou a empresa escrito pelo Ollama (hoje `--hook` é texto seu, conferido pelo guard).
- Alertas de recrutadores por e-mail alimentando o ledger.
- Qualquer envio automático ou leitura da caixa do LinkedIn: proibido pelos guardrails e pelos termos do site.
