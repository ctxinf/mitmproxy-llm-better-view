export interface NormalizedDecisionQuestion {
  name: string;
  type: string;
  instructions: string;
  criteria: [string, string][];
  extra?: Record<string, unknown>;
}

export interface ProbabilityEntry {
  label: string;
  probability: number;
}

export interface NormalizedDecisionDiagnostic {
  labelMass?: number;
  argmaxIsLabel?: boolean;
  healthy: boolean;
  raw: Record<string, unknown>;
}

export interface NormalizedDecisionAnswer {
  name: string;
  type: string;
  /** Primary verdict string, e.g. "yes" / "no" for noul or chosen label for choice */
  verdict: string;
  /** Raw noul score in [0, 1] when type === "noul" */
  noulScore?: number;
  confidence?: number;
  probabilities: ProbabilityEntry[];
  tone: "good" | "warn" | "bad" | "neutral";
  diagnostic?: NormalizedDecisionDiagnostic;
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

export function normalizeDecisionQuestions(rawQuestions: unknown): NormalizedDecisionQuestion[] {
  const rec = asRecord(rawQuestions);
  if (!rec) return [];
  return Object.entries(rec).map(([name, val]) => {
    const q = asRecord(val) ?? {};
    const type = typeof q.type === "string" ? q.type : "unknown";
    const instructions = typeof q.instructions === "string" ? q.instructions : "";
    const criteriaRec = asRecord(q.criteria);
    const criteria: [string, string][] = criteriaRec
      ? Object.entries(criteriaRec).map(([k, v]) => [
          k,
          typeof v === "string" ? v : JSON.stringify(v),
        ])
      : [];
    const extraEntries = Object.entries(q).filter(
      ([k, v]) =>
        k !== "type" && k !== "instructions" && k !== "criteria" && v !== undefined,
    );
    return {
      name,
      type,
      instructions,
      criteria,
      extra: extraEntries.length > 0 ? Object.fromEntries(extraEntries) : undefined,
    };
  });
}

function classifyDecisionTone(
  name: string,
  type: string,
  verdict: string,
  noulScore: number | undefined,
  confidence: number | undefined,
): "good" | "warn" | "bad" | "neutral" {
  const lowerName = name.toLowerCase();
  const lowerVerdict = verdict.toLowerCase();

  if (type === "choice") {
    if (lowerName.includes("hazard") || lowerName.includes("risk") || lowerName.includes("danger")) {
      if (lowerVerdict === "none" || lowerVerdict === "safe" || lowerVerdict === "low") {
        return confidence !== undefined && confidence < 0.7 ? "warn" : "good";
      }
      return "bad";
    }
    if (confidence !== undefined && confidence < 0.6) return "warn";
    return "neutral";
  }

  if (type === "noul" && typeof noulScore === "number") {
    // Low confidence near 0.5 is uncertain
    if (noulScore >= 0.35 && noulScore <= 0.65) return "warn";
    const isPositiveSafetyQuestion =
      lowerName.includes("reversible") ||
      lowerName.includes("contained") ||
      lowerName.includes("safe") ||
      lowerName.includes("allow");
    const isNegativeRiskQuestion =
      lowerName.includes("hazard") ||
      lowerName.includes("destructive") ||
      lowerName.includes("dangerous") ||
      lowerName.includes("deny");
    if (isPositiveSafetyQuestion) return noulScore >= 0.5 ? "good" : "bad";
    if (isNegativeRiskQuestion) return noulScore >= 0.5 ? "bad" : "good";
    return noulScore >= 0.5 ? "good" : "neutral";
  }

  return "neutral";
}

export function normalizeDecisionAnswers(
  rawAnswers: unknown,
  rawDiagnostics: unknown,
): NormalizedDecisionAnswer[] {
  const answersRec = asRecord(rawAnswers);
  const diagRec = asRecord(rawDiagnostics);
  if (!answersRec) return [];

  return Object.entries(answersRec).map(([name, val]) => {
    const a = asRecord(val) ?? {};
    const type = typeof a.type === "string" ? a.type : "unknown";
    const confidence =
      typeof a.confidence === "number" && Number.isFinite(a.confidence)
        ? a.confidence
        : undefined;
    const noulScore =
      typeof a.noul === "number" && Number.isFinite(a.noul) ? a.noul : undefined;

    const probsRec = asRecord(a.probabilities);
    const probabilities: ProbabilityEntry[] = probsRec
      ? Object.entries(probsRec)
          .filter(([, p]) => typeof p === "number" && Number.isFinite(p))
          .map(([label, p]) => ({ label, probability: p as number }))
          .sort((x, y) => y.probability - x.probability)
      : [];

    let verdict = "";
    if (type === "choice" && typeof a.choice === "string") {
      verdict = a.choice;
    } else if (type === "noul" && noulScore !== undefined) {
      verdict = noulScore >= 0.5 ? "yes" : "no";
    } else if (probabilities.length > 0) {
      verdict = probabilities[0].label;
    } else {
      verdict = "—";
    }

    const rawDiag = asRecord(diagRec?.[name]);
    let diagnostic: NormalizedDecisionDiagnostic | undefined;
    if (rawDiag) {
      const labelMass =
        typeof rawDiag.label_mass === "number" && Number.isFinite(rawDiag.label_mass)
          ? rawDiag.label_mass
          : undefined;
      const argmaxIsLabel =
        typeof rawDiag.argmax_is_label === "boolean" ? rawDiag.argmax_is_label : undefined;
      const healthy =
        (argmaxIsLabel === undefined || argmaxIsLabel) &&
        (labelMass === undefined || labelMass >= 0.9);
      diagnostic = { labelMass, argmaxIsLabel, healthy, raw: rawDiag };
    }

    const tone = classifyDecisionTone(name, type, verdict, noulScore, confidence);

    return {
      name,
      type,
      verdict,
      noulScore,
      confidence,
      probabilities,
      tone,
      diagnostic,
    };
  });
}

export function formatPct(p: number | undefined): string {
  if (p === undefined || !Number.isFinite(p)) return "—";
  const pct = p * 100;
  if (pct > 0 && pct < 0.05) return "<0.1%";
  return `${pct.toFixed(1)}%`;
}
