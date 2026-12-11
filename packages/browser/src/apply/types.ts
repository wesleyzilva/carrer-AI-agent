export type FieldKind = "text" | "textarea" | "email" | "tel" | "url" | "number" | "select" | "radio" | "checkbox" | "file" | "combobox";

/** Um campo do formulário, lido da página pelo rótulo (nunca por seletor fixo do site). */
export interface FormField {
  /** Valor do atributo data-career-field que a extração põe no elemento. */
  key: string;
  label: string;
  kind: FieldKind;
  required: boolean;
  /** select, radio e checkbox em grupo. */
  options?: string[] | undefined;
  /** radio/checkbox em grupo: key de cada opção, na mesma ordem de `options`. */
  optionKeys?: string[] | undefined;
  maxLength?: number | undefined;
}

export interface ResolvedField {
  answer: string;
  resolver: string;
  confidence: number;
  needsReview: boolean;
  reason?: string | undefined;
}

export interface FieldQuery {
  label: string;
  type?: "text" | "textarea" | "select" | "radio" | "checkbox" | "number" | undefined;
  options?: string[] | undefined;
  required?: boolean | undefined;
  maxLength?: number | undefined;
}

/** Quem resolve o campo (na CLI, o AnswerEngine do @career/llm). */
export type ResolveField = (query: FieldQuery) => Promise<ResolvedField>;

export type FillAction = "fill" | "upload_cv" | "skip_human" | "skip_optional";

export interface PlannedField {
  field: FormField;
  action: FillAction;
  answer: string;
  resolver: string;
  confidence: number;
  needsReview: boolean;
  reason?: string | undefined;
}

export type PlanStatus = "READY" | "REVIEW";

export interface FillPlan {
  fields: PlannedField[];
  status: PlanStatus;
  /** Obrigatórios que ficaram sem resposta automática. */
  pending: string[];
  /** Preenchidos, mas com confiança baixa ou marcados para revisão. */
  toReview: string[];
}
