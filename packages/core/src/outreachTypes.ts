/**
 * Tipos compartilhados do relacionamento com recrutadores (banco e @career/outreach).
 * Ficam no core para o banco não depender do pacote de mensagens.
 */
export type OutreachLang = "en" | "pt";

/** invite_note: nota do convite · first_message: 1ª mensagem após conectar · followup: demais envios. */
export type TouchKind = "invite_note" | "first_message" | "followup";

/** Direção do toque: out = enviado por mim, in = resposta do recrutador. */
export type TouchDirection = "out" | "in";

export type RecruiterStatus =
  | "invite_pending" // convite enviado, ainda não aceito
  | "connected" // conectado, nenhuma mensagem minha ainda
  | "messaged" // enviei mensagem e aguardo resposta
  | "replied" // o recrutador respondeu
  | "in_conversation" // conversa ativa (marcado por mim)
  | "cold" // sem resposta depois dos follow-ups
  | "closed"; // encerrado (vaga fechada, sem fit, pedido de parar)

export const RECRUITER_STATUSES: readonly RecruiterStatus[] = [
  "invite_pending",
  "connected",
  "messaged",
  "replied",
  "in_conversation",
  "cold",
  "closed",
];

/** Bloco de mensagem enviado: id estável e versão do texto no momento do envio. */
export interface BlockRef {
  id: string;
  version: number;
}
