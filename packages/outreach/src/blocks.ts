import type { OutreachLang, TouchKind } from "@career/core";

/**
 * Papel do bloco em cada tipo de toque:
 * - core: entra sempre que ainda não foi enviado;
 * - optional: entra por prioridade, dentro do orçamento de caracteres e do teto de blocos novos;
 * - framing: saudação, fecho e assinatura; se repetem por natureza e não entram no "já enviado".
 */
export type BlockRole = "core" | "optional" | "framing";

export interface Block {
  id: string;
  /** Sobe quando o texto muda de forma relevante: quem recebeu a versão antiga recebe a nova como atualização. */
  version: number;
  use: Partial<Record<TouchKind, BlockRole>>;
  /** Ordem de montagem no texto final. */
  order: number;
  /** Menor = escolhido antes entre os opcionais. */
  priority: number;
  status: "ready" | "pending";
  pendingReason?: string;
  /** Tokens {name} e {url}. */
  text: Record<OutreachLang, string>;
  /**
   * Trechos (sem acento, minúsculos) que identificam o bloco em mensagens já enviadas.
   * Usados na importação do export do LinkedIn e ao registrar um texto editado à mão.
   */
  fingerprints: string[];
}

/**
 * Fatos e termos de busca do recrutador estão no portfolio (`src/data/sync.test.js`) e no
 * LinkedIn: headline "Applied AI Engineer & Agentic TPM", 14+ anos, 20+ projetos.
 * Números de liderança ficam no bloco `lideranca`, pendente até os dois lados concordarem.
 */
export const BLOCKS: readonly Block[] = [
  {
    id: "nota_convite",
    version: 1,
    use: { invite_note: "core" },
    order: 0,
    priority: 0,
    status: "ready",
    text: {
      en: "Hi{name}, I'm Wesley, an Applied AI Engineer & Agentic TPM in Brazil, open to remote roles. Would be great to connect!",
      pt: "Olá{name}, sou o Wesley, Applied AI Engineer & Agentic TPM, no Brasil e aberto a vagas remotas. Será um prazer conectar!",
    },
    fingerprints: [],
  },
  {
    id: "abertura",
    version: 1,
    use: { first_message: "core" },
    order: 10,
    priority: 0,
    status: "ready",
    text: {
      en: "Hi{name}, great to connect!\n\nI'm Wesley Silva, an Applied AI Engineer & Agentic TPM based in Brazil, exploring international, full-time remote opportunities.",
      pt: "Olá{name}, que bom conectar!\n\nSou o Wesley Silva, Applied AI Engineer & Agentic TPM, no Brasil, e estou explorando oportunidades remotas, em tempo integral, em empresas internacionais.",
    },
    fingerprints: ["great to connect", "que bom conectar", "exploring international, full-time remote", "explorando oportunidades remotas"],
  },
  {
    id: "retomada",
    version: 1,
    use: { followup: "framing" },
    order: 10,
    priority: 0,
    status: "ready",
    text: {
      en: "Hi{name}, following up on my earlier message with a bit more about my background.",
      pt: "Olá{name}, retomando minha mensagem anterior com um pouco mais sobre a minha trajetória.",
    },
    fingerprints: [],
  },
  {
    id: "credenciais",
    version: 1,
    use: { first_message: "optional", followup: "optional" },
    order: 20,
    priority: 1,
    status: "ready",
    text: {
      en: "14+ years in tech | 20+ projects delivered. My experience spans Payments, HR, Legal, Billing, Customer Care and global 24/7 operations, including collaboration with teams in India.",
      pt: "14+ anos em tecnologia | 20+ projetos entregues. Minha experiência passa por Pagamentos, RH, Legal, Billing, Customer Care e operações globais 24/7, incluindo trabalho com times na Índia.",
    },
    fingerprints: ["14+ years in tech", "20+ projects delivered", "14+ anos em tecnologia", "20+ projetos entregues", "24/7 operations", "operacoes globais 24/7"],
  },
  {
    id: "iniciativas",
    version: 1,
    use: { first_message: "optional", followup: "optional" },
    order: 30,
    priority: 2,
    status: "ready",
    text: {
      en: "Over the past two years I've focused on Payments and Regulated Data, in three strategic initiatives: Cloud Migration (M&A), Data Migration in regulated payment environments, and PCI cybersecurity and compliance.",
      pt: "Nos últimos dois anos, atuei em Pagamentos e Dados Regulados, em três iniciativas estratégicas: migração de nuvem (M&A), migração de dados em ambientes regulados de pagamentos e cibersegurança PCI, com foco em conformidade.",
    },
    fingerprints: ["cloud migration (m&a)", "pci cybersecurity", "regulated data", "dados regulados", "migracao de nuvem (m&a)"],
  },
  {
    id: "lideranca",
    version: 1,
    use: { first_message: "optional", followup: "optional" },
    order: 35,
    priority: 3,
    status: "pending",
    pendingReason:
      "números divergem: 30+ pessoas e 4 squads (mensagem do LinkedIn) × 35+ pessoas e 5 squads (script do vídeo, SAFe PI Planning). Confirme um só e troque o status para ready.",
    text: {
      en: "I've led 4 squads at once and managed 30+ engineers, including distributed teams.",
      pt: "Já liderei 4 squads ao mesmo tempo e gerenciei 30+ engenheiros, incluindo times distribuídos.",
    },
    fingerprints: ["30+ engineers", "4 squads", "30+ engenheiros"],
  },
  {
    id: "stack",
    version: 1,
    use: { first_message: "optional", followup: "optional" },
    order: 40,
    priority: 4,
    status: "ready",
    text: {
      en: "I combine technical leadership with hands-on AI Engineering, Java, Angular, SRE, Data Engineering and AI-driven development to help global teams deliver measurable business outcomes.",
      pt: "Combino liderança técnica com a prática em AI Engineering, Java, Angular, SRE, Engenharia de Dados e desenvolvimento orientado por IA, para ajudar times globais a entregar resultados de negócio mensuráveis.",
    },
    fingerprints: ["hands-on ai engineering", "ai-driven development", "pratica em ai engineering", "orientado por ia"],
  },
  {
    id: "founder",
    version: 1,
    use: { first_message: "optional", followup: "optional" },
    order: 45,
    priority: 5,
    status: "ready",
    text: {
      en: "I'm also Engineer & Founder of DataSocIAl (since 2025).",
      pt: "Também sou Engineer & Founder da DataSocIAl (desde 2025).",
    },
    fingerprints: ["datasocial"],
  },
  {
    id: "busca",
    version: 1,
    use: { first_message: "core" },
    order: 50,
    priority: 0,
    status: "ready",
    text: {
      en: "I'm seeking full-time remote engagements lasting 1-3 years, where I can contribute to complex technology transformations and deliver lasting business impact.",
      pt: "Busco atuações remotas em tempo integral, de 1 a 3 anos, em que eu possa contribuir com transformações tecnológicas complexas e gerar impacto duradouro no negócio.",
    },
    fingerprints: ["full-time remote engagements", "atuacoes remotas em tempo integral"],
  },
  {
    id: "prova",
    version: 1,
    use: { first_message: "core", followup: "optional" },
    order: 60,
    priority: 0,
    status: "ready",
    text: {
      en: "My portfolio shows the work, and with #askToTPM you can paste a job description and see how I fit: {url}",
      pt: "O portfolio mostra o trabalho, e no #askToTPM você cola a descrição de uma vaga e vê como me encaixo: {url}",
    },
    fingerprints: ["asktotpm", "wesleyzilva.github.io/portfolio"],
  },
  {
    id: "fechamento",
    version: 1,
    use: { first_message: "core" },
    order: 90,
    priority: 0,
    status: "ready",
    text: {
      en: "I'd be happy to explore opportunities or exchange ideas!",
      pt: "Será um prazer conversar sobre oportunidades ou trocar ideias!",
    },
    fingerprints: ["explore opportunities or exchange ideas", "trocar ideias"],
  },
  {
    id: "fechamento_followup",
    version: 1,
    use: { followup: "framing" },
    order: 90,
    priority: 0,
    status: "ready",
    text: {
      en: "If useful, I can share more detail on any of this, or the CV that best fits a role you have in mind.",
      pt: "Se fizer sentido, compartilho mais detalhes de qualquer ponto, ou o CV mais adequado a uma vaga que você tenha em mente.",
    },
    fingerprints: [],
  },
  {
    id: "assinatura",
    version: 1,
    use: { first_message: "framing", followup: "framing" },
    order: 100,
    priority: 0,
    status: "ready",
    text: {
      en: "Wesley Silva\nApplied AI Engineer | Agentic TPM",
      pt: "Wesley Silva\nApplied AI Engineer | Agentic TPM",
    },
    fingerprints: [],
  },
];

export const blockById = (id: string, blocks: readonly Block[] = BLOCKS): Block | undefined => blocks.find((b) => b.id === id);
