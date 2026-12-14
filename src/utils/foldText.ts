/**
 * Text lowered and stripped of its accents (NFD, combining marks removed;
 * Odoo's `cleanTerm`): the form names, terms, message texts and option
 * titles are compared in, so « Élan » and « elan » match.
 */
export function foldText(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}
