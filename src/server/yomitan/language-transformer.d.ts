export interface TransformedText {
  text: string;
  /** Bit flags for the kinds of word this can be. 0 means any. */
  conditions: number;
  /** The forms that were undone, the last one undone first. */
  trace: { transform: string; ruleIndex: number; text: string }[];
}

export class LanguageTransformer {
  addDescriptor(descriptor: unknown): void;
  transform(sourceText: string): TransformedText[];
  getConditionFlagsFromPartsOfSpeech(partsOfSpeech: string[]): number;
  getUserFacingInflectionRules(rules: string[]): { name: string; description?: string }[];
  static conditionsMatch(currentConditions: number, nextConditions: number): boolean;
}
