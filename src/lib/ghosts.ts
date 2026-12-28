import { z } from "zod";

/**
 * A ghost backer: a portfolio for someone with no account yet. It's just a name that splits, funds and fees use. When
 * they sign up, `linked_id` hands it to their account; the rows recorded under the ghost's name are never rewritten,
 * so assigning can be undone.
 */
export const ghostSchema = z.object({
  ghost_id: z.string().trim().min(1),
  name: z.string().trim().default(""),
  /** The account it now belongs to; "" while it's nobody's. */
  linked_id: z.string().trim().toLowerCase().default(""),
  created_by: z.string().default(""),
  created_at: z.string().default(""),
  linked_by: z.string().default(""),
  linked_at: z.string().default(""),
  _row_version: z.number().int().positive(),
});
export type Ghost = z.infer<typeof ghostSchema>;

export interface Person {
  id: string;
  name: string;
}

const clean = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();

/** The team plus each assigned ghost's name under the account it belongs to, so either name finds the same person. */
export function withGhostNames<T extends Person>(team: T[], ghosts: Ghost[]): Person[] {
  const aliases = ghosts.flatMap((ghost) => (ghost.linked_id && ghost.name && team.some((person) => person.id === ghost.linked_id) ? [{ id: ghost.linked_id, name: ghost.name }] : []));
  return [...team, ...aliases];
}

/** One key per person, whichever of their names or their id is given: the account id, else the name itself. */
export function personKeyOf(people: Person[]): (value: string) => string {
  const ids = new Map<string, string>();
  for (const person of people) for (const known of [person.id, person.name]) if (clean(known) && !ids.has(clean(known))) ids.set(clean(known), person.id.toLowerCase());
  return (value) => ids.get(clean(value)) ?? clean(value);
}

/** Names go in "Name:pct|Name@date" cells, so those characters are refused. */
export const ghostNameSchema = z
  .string()
  .transform((name) => name.normalize("NFKC").trim().replace(/\s+/g, " "))
  .refine((name) => name.length > 0 && name.length <= 60 && /[\p{L}\p{N}]/u.test(name) && !/[|:@\p{C}]/u.test(name), "Use a name with letters or numbers, without | : or @");
