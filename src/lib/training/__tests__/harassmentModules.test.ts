import { describe, expect, it } from "vitest";
import { TRAINING_MODULES } from "@/lib/training/harassmentModules";

describe("harassment training modules", () => {
  it("has unique ids, slides, and answerable quizzes", () => {
    expect(new Set(TRAINING_MODULES.map((module) => module.id)).size).toBe(TRAINING_MODULES.length);
    for (const training of TRAINING_MODULES) {
      expect(training.slides.length).toBeGreaterThan(0);
      expect(training.quiz.length).toBeGreaterThan(0);
      for (const question of training.quiz) {
        expect(question.answer).toBeGreaterThanOrEqual(0);
        expect(question.answer).toBeLessThan(question.options.length);
        expect(new Set(question.options).size).toBe(question.options.length);
      }
      // Paragraphs are React keys within a slide.
      for (const slide of training.slides) expect(new Set(slide.body).size).toBe(slide.body.length);
    }
  });
});
