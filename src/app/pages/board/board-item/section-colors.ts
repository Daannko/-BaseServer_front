/** Muted colours told apart at a glance, given to sections in the order they
 *  were made. A colour the user picks for a section wins over these. */
const SECTION_HUES = ['#b07f6d', '#a39468', '#7a9a83', '#7695a8', '#9289aa'];

export function sectionHue(index: number): string {
  return SECTION_HUES[index % SECTION_HUES.length];
}
