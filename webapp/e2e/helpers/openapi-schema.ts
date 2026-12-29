import { readFileSync } from "node:fs";
import { join } from "node:path";
import yaml from "js-yaml";
import * as z from "zod";

/**
 * The schemas of openapi/integration-v1.yaml as something a real answer can
 * be checked against.
 *
 * Strict: a field the file does not name is a finding too. A renamed field is
 * otherwise only half visible — most of them are optional, so its old name
 * going missing says nothing.
 */

export interface Operation {
  responses: Record<string, { $ref?: string; content?: Record<string, { schema: Json }> }>;
}
type Json = Record<string, unknown>;

export interface ApiSpec {
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, Json>; responses: Record<string, { content?: Record<string, { schema: Json }> }> };
}

export const apiSpec = yaml.load(readFileSync(join(__dirname, "..", "..", "openapi", "integration-v1.yaml"), "utf8")) as ApiSpec;

/** `$ref`s moved to `$defs`, and every plain object closed to fields it does not name. */
function closed(node: unknown, open = false): unknown {
  if (Array.isArray(node)) return node.map((n) => closed(n));
  if (!node || typeof node !== "object") return node;
  const out: Json = {};
  for (const [key, value] of Object.entries(node as Json)) {
    if (key === "$ref") out.$ref = String(value).replace("#/components/schemas/", "#/$defs/");
    else if (key === "properties") out.properties = Object.fromEntries(Object.entries(value as Json).map(([k, v]) => [k, closed(v)]));
    // The parts of an allOf each see the whole object, so neither may close it.
    else if (key === "allOf") out.allOf = (value as unknown[]).map((v) => closed(v, true));
    else if (key !== "description" && key !== "examples" && key !== "default") out[key] = closed(value);
  }
  if (out.properties && out.additionalProperties === undefined && !open) out.additionalProperties = false;
  return out;
}

const defs = closed(apiSpec.components.schemas) as Json;

/** What `body` breaks in the documented answer, one line per problem; empty when it fits. */
export function responseProblems(path: string, method: string, status: number, body: unknown): string[] {
  const documented = apiSpec.paths[path]?.[method]?.responses[String(status)];
  if (!documented) return [`${method.toUpperCase()} ${path} answered ${status}, which the file does not list`];
  const response = documented.$ref ? apiSpec.components.responses[documented.$ref.split("/").pop()!] : documented;
  // Every error has the one shape, also where the file only words what it means.
  const schema = response.content?.["application/json"]?.schema ?? (status >= 400 ? apiSpec.components.schemas.Error : undefined);
  if (!schema) return [`${method.toUpperCase()} ${path} ${status} has no schema`];
  const checked = z.fromJSONSchema({ ...(closed(schema) as Json), $defs: defs } as never).safeParse(body);
  return checked.success ? [] : checked.error.issues.map((i) => `${i.path.join(".") || "(answer)"}: ${i.message}`);
}
