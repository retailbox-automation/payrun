// Minimal JSON Schema subset used for tool inputs: the same object is advertised in tools/list and enforced here.
// Supported: type object|string, properties, required, additionalProperties:false, maxLength, pattern, enum.
// Returns an error string, or null when the value is valid.
export function validateArguments(schema, value) {
  if (value === undefined || value === null) value = {};
  if (typeof value !== 'object' || Array.isArray(value)) return 'arguments must be a JSON object';
  const properties = schema.properties ?? {};
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(properties, key)) return `unknown argument "${key.slice(0, 40)}"`;
  }
  for (const key of schema.required ?? []) {
    if (!Object.hasOwn(value, key)) return `missing required argument "${key}"`;
  }
  for (const [key, rule] of Object.entries(properties)) {
    if (!Object.hasOwn(value, key)) continue;
    const item = value[key];
    if (rule.type === 'string') {
      if (typeof item !== 'string') return `"${key}" must be a string`;
      if (rule.maxLength != null && item.length > rule.maxLength) return `"${key}" is longer than ${rule.maxLength} characters`;
      if (rule.pattern && !new RegExp(rule.pattern).test(item)) return `"${key}" has an invalid format`;
      if (rule.enum && !rule.enum.includes(item)) return `"${key}" must be one of: ${rule.enum.join(', ')}`;
    } else {
      return `unsupported schema type for "${key}"`;
    }
  }
  return null;
}
