import type { JSONContent } from '@tiptap/core';

/** A ready-made question, so the user doesn't have to write one. */
export interface Preset {
  id: string;
  label: string;
  /** What the model is told. */
  instruction: string;
  /** Offered for: notes that are all code, notes with other text, or both. */
  for?: 'code' | 'text';
}

const PRESETS: Preset[] = [
  {
    id: 'explain',
    label: 'Explain',
    instruction:
      'Explain this so that a learner understands it: what it says or does, why, and what is easy to get wrong. ' +
      'Keep it short, with a small example where it helps. Do not change the notes.',
  },
  {
    id: 'facts',
    label: 'Fact check',
    instruction:
      'Check every factual and technical claim, including what code comments say. Give an edit for each claim that is wrong, ' +
      'outdated or misleading, with "why" naming the mistake. Change nothing that is only a matter of style. ' +
      'Name in "message" what you could not judge for sure. If everything is right, answer that it is.',
  },
  {
    id: 'bugs',
    label: 'Find bugs',
    for: 'code',
    instruction:
      'Look for bugs: wrong results, crashes, missed edge cases, leaks. Give an edit that fixes each one, with "why" ' +
      'naming what goes wrong. Leave style alone. If there are none, answer that you found none.',
  },
  {
    id: 'mistakes',
    label: 'Fix spelling',
    for: 'text',
    instruction:
      'Fix spelling, grammar and punctuation. Keep the wording, tone and meaning. Do not touch code. ' +
      'If there is nothing to fix, answer that there is not.',
  },
  {
    id: 'improve',
    label: 'Improve code',
    for: 'code',
    instruction:
      'Suggest improvements that make this code clearer or more idiomatic without changing what it does. ' +
      'Give an edit for each one and leave good code alone.',
  },
  {
    id: 'simplify',
    label: 'Make simpler',
    for: 'text',
    instruction:
      'Rewrite the text in simpler, shorter sentences. Keep every fact and all code as it is.',
  },
  {
    id: 'missing',
    label: 'What is missing?',
    instruction:
      'Find the most important things about this topic that are missing here, at most five. Give an edit for each one ' +
      'that adds it in a line or two at the place where it belongs, in the style of the notes. ' +
      'If nothing important is missing, answer that.',
  },
  {
    id: 'comments',
    label: 'Add comments',
    for: 'code',
    instruction:
      'Add short comments to the parts of the code that are not obvious. Do not change the code itself.',
  },
  {
    id: 'example',
    label: 'Give an example',
    instruction:
      'Give a short, practical example of what this is about, with code if it is about programming, and a line on ' +
      'what it shows. Answer only, do not change the notes.',
  },
  {
    id: 'table',
    label: 'Turn into a table',
    instruction: 'Turn this into a table with fitting columns. Keep all the information.',
  },
];

/** The ones that make sense for these blocks. */
export function presetsFor(blocks: JSONContent[]): Preset[] {
  const isCode = blocks.length > 0 && blocks.every((b) => b.type === 'codeBlock' || !b.content?.length);
  const hasCode = blocks.some((b) => b.type === 'codeBlock');
  return PRESETS.filter(
    (p) => !p.for || (p.for === 'code' ? hasCode : !isCode),
  );
}

export function presetById(id: string | null | undefined): Preset | null {
  return PRESETS.find((p) => p.id === id) ?? null;
}

/** The instruction for a chosen preset, what was typed, or both. */
export function buildInstruction(preset: Preset | null, typed: string): string {
  if (!preset) return typed;
  const parts = [preset.instruction];
  if (typed) parts.push(`The user adds: ${typed}`);
  parts.push('Write answers and reasons in the language of the notes.');
  return parts.join('\n');
}
