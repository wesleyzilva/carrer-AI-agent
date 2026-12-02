# Guardrails

O que o agente nunca faz em nome do candidato. Código em `packages/core/src/guardrails.ts` (funções puras, testadas em `guardrails.test.ts`) e regras públicas em `packages/config/src/guardrails.ts`.

## Onde ficam os valores

Pisos de salário, pretensão, câmbio, empresas bloqueadas, termos internos e respostas de autorização de trabalho vêm só do `.env` (`GUARD_*`, ver `.env.example`). O repositório guarda apenas os nomes das chaves. Esses valores nunca vão para log, banco de vagas ou resumo: `publicDecision` devolve só status, motivos, tipo de contratação e o salário anunciado pela vaga.

Sem `GUARD_CONTRACTOR_FLOOR_USD_H` e `GUARD_ASK_USD_H`, nada é liberado para candidatura (falha fechada): as vagas aparecem para leitura, em revisão.

## Status de uma vaga

- `ok`: pode receber candidatura;
- `review`: aparece, mas a pessoa confirma um ponto antes (`pnpm career apply <id> --reviewed`);
- `block`: nunca recebe candidatura.

A decisão por score nunca passa por cima: `block` vence AUTO_APPLY, e `review` fica no máximo em revisão manual.

## 1. Vaga que nunca recebe candidatura

| Regra | Motivo | Status |
|---|---|---|
| Contrato (PJ, B2B, 1099, freelance) ou vaga sem tipo pagando abaixo do piso de contrato | `pay_below_floor` | block |
| Emprego (CLT, W-2, EOR) com salário-base abaixo do salário-base atual | `pay_below_floor` | block |
| Faixa que cruza o piso | `pay_range_crosses_floor` | review |
| Salário em moeda sem câmbio, ou período deduzido sem "/h", "/month" ou "/year" | `pay_unconverted`, `pay_period_guessed` | review |
| Só EUA, só Europa, exige autorização de trabalho em outro país | `location_restricted` | block |
| Exige clearance de segurança ou mudança de país | `requirement_blocked` | block |
| Remoto sem país, local misto, presencial, híbrido ou sem patrocínio | `location_unclear`, `location_mixed`, `location_needs_review` | review |
| Sinal de golpe: taxa, dados bancários, entrevista só por Telegram ou WhatsApp | `scam_signal` | block |
| Empresa bloqueada (`GUARD_BLOCKED_COMPANIES`) | `blocked_company` | block |
| Cargo fora do alvo: estágio, júnior, vendas por comissão, anotação de dados, tutor | `off_target_role` | block |
| Mesma URL, ou mesma empresa e cargo em 90 dias | `already_applied` | block |
| 2 candidaturas na mesma empresa em 30 dias | `company_cap` | block |
| Limite diário (`GLOBAL_LIMITS.maxPerDay`) atingido | `daily_cap` | review |

Salário vira USD por hora: ano ÷ 2.080 h, mês ÷ 173,3 h, reais pelo câmbio do `.env`. Vaga de emprego anuncia o salário-base, então o piso de emprego é o salário-base atual, não o pacote total: comparar base com pacote bloquearia aumentos reais.

## 2. Resposta que nunca sai (`checkAnswers`, antes do Enviar)

- salário abaixo do piso, ou qualquer menção ao mínimo ou ao breakeven;
- inglês "native", "C2" ou "bilingual" (o perfil diz profissional);
- mais anos de experiência que o perfil;
- skill que o CV não tem (as lacunas da vaga entram em `missingSkills`);
- CPF ou cartão fora do campo próprio;
- termo interno do empregador (`GUARD_INTERNAL_TERMS`);
- pergunta demográfica com resposta diferente da escolhida;
- autorização de trabalho, visto e mudança sem resposta aprovada em `GUARD_WORK_AUTHORIZATION`;
- declarações, termos e assinaturas: sempre a pessoa.

O texto gerado pela IA continua passando por `guardGeneratedText` (`packages/llm`).

## 3. Ação que fica com a pessoa

`HUMAN_ONLY_ACTIONS`: clicar em Enviar (fora de AUTO liberado), fazer teste ou entrevista gravada, criar conta, aceitar termos, resolver captcha, assinar declarações, mandar convite ou mensagem no LinkedIn, anexar algo além do CV.

AUTO só com guardrail `ok`, modo AUTO e site fora de `NEVER_AUTO_SITES` (LinkedIn, Indeed e Glassdoor, cujos termos proíbem automação): `canSubmit`.

## 4. Texto que sai

`outgoingProblems` confere resumo ou mensagem antes de sair: sem menção ao mínimo e sem termo interno.

## Recalcular os pisos

```bash
pnpm career rates --base <salário-base anual R$> --package <remuneração total anual R$> --usd-brl <câmbio>
```

- `base`: salário-base por hora paga (2.080 h). É o piso de emprego.
- `package`: tudo o que a empresa paga (dinheiro, benefícios, previdência, FGTS) por hora paga.
- `breakeven`: a taxa de contrato que repõe o pacote faturando só as horas trabalhadas (1.832 h, sem férias e feriados pagos) e pagando os custos de PJ (17,5% do faturamento por padrão: Simples Nacional, INSS e IR do pró-labore, contador, câmbio). É uma estimativa conservadora, porque o PJ paga menos imposto que o CLT; confirme com o contador.

Nada desse comando é gravado: copie os resultados para o `.env`.
