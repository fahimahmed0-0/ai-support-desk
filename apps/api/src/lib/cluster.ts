import type { QuestionGroupDto } from "@support-desk/shared";

export interface EmbeddedQuestion {
  text: string;
  embedding: number[];
}

const dot = (a: number[], b: number[]) => {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i]! * b[i]!;
  return sum;
};

/**
 * Groups similar questions: each question joins the first group whose first question is at
 * least `threshold` similar (vectors are normalized, so the dot product is the cosine).
 * Largest groups first.
 */
export function groupQuestions(
  questions: EmbeddedQuestion[],
  threshold: number,
  maxGroups = 20,
): QuestionGroupDto[] {
  const groups: Array<{ lead: EmbeddedQuestion; texts: string[] }> = [];
  for (const question of questions) {
    const home = groups.find((g) => dot(g.lead.embedding, question.embedding) >= threshold);
    if (home) home.texts.push(question.text);
    else groups.push({ lead: question, texts: [question.text] });
  }
  return groups
    .sort((a, b) => b.texts.length - a.texts.length)
    .slice(0, maxGroups)
    .map((g) => ({ count: g.texts.length, example: g.lead.text, examples: g.texts.slice(0, 3) }));
}
