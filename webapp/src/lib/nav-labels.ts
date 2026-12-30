import type en from "../../messages/en.json";

type NavMessages = (typeof en)["nav"];

/** A name under `nav.*` in the catalogues: a misspelt one does not compile. */
export type NavLabelKey = { [K in keyof NavMessages]: NavMessages[K] extends string ? K : never }[keyof NavMessages];
