/**
 * For tests: how `value` differs from a schema in the OpenAPI file. Covers the
 * parts of JSON Schema that file uses. A field the schema does not name counts
 * as a difference, so the file cannot fall behind the API.
 */
type Schema = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function typeOf(v: unknown): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (typeof v === "number") return Number.isInteger(v) ? "integer" : "number";
  return typeof v;
}

export function differences(spec: Schema, name: string, value: unknown): string[] {
  const check = (schema: Schema, v: unknown, at: string): string[] => {
    if (schema.$ref) return check(spec.components.schemas[schema.$ref.split("/").pop()!], v, at);
    const allowed: string[] = [schema.type].flat();
    const type = typeOf(v);
    if (!allowed.includes(type) && !(type === "integer" && allowed.includes("number"))) {
      return [`${at}: is ${type}, the spec says ${allowed.join(" or ")}`];
    }
    if (type === "string" && schema.format === "uuid" && !UUID.test(v as string)) return [`${at}: is not a uuid`];
    if (type === "string" && schema.format === "date-time" && Number.isNaN(Date.parse(v as string))) return [`${at}: is not a date`];
    if (type === "array") return (v as unknown[]).flatMap((x, i) => check(schema.items, x, `${at}[${i}]`));
    if (type !== "object") return [];
    const fields = v as Record<string, unknown>;
    return [
      ...(schema.required ?? []).filter((k: string) => !(k in fields)).map((k: string) => `${at}.${k}: is missing`),
      ...Object.keys(fields).flatMap((k) =>
        schema.properties?.[k] ? check(schema.properties[k], fields[k], `${at}.${k}`) : [`${at}.${k}: is not in the spec`]
      ),
    ];
  };
  return check({ $ref: `/${name}` }, value, name);
}
