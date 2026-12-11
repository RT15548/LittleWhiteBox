// Compact JSON Schema for the two public retrieval endpoints of each channel.
export const str = description => ({ type: 'string', description });
export const flag = description => ({ type: 'boolean', description });
export const choice = (values, description) => ({ ...str(description), enum: values.split(' ') });
export const integer = (minimum, maximum, description) => ({ type: 'integer', minimum, maximum, description });
export const list = (items, description, limits = {}) => ({ type: 'array', items, description, ...limits });
export const obj = (properties, required = []) => ({ type: 'object', properties, ...(required.length && { required }), additionalProperties: false });
export const either = (description, ...anyOf) => ({ description, anyOf });
export const query = { ...str('What to search the public web for.'), pattern: '\\S' };
export const urls = maxItems => list({ type: 'string', minLength: 1 }, 'Public HTTP(S) URLs to read.', { minItems: 1, maxItems });
