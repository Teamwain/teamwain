// Test helper (T10a, #251): renders the body GitHub makes from a filled issue form.
import { EMPTY_RESPONSE, FORM_KEYS, formLabel } from '../issue-form.mjs';

/** The body GitHub renders from a filled form: `### label`, a blank line, the value (`_No response_` when empty). `values`: key -> value; missing keys are empty. */
export function formBody(values, lang = 'en') {
  return FORM_KEYS.map((k) => `### ${formLabel(k, lang)}\n\n${values[k] === undefined || values[k] === '' ? EMPTY_RESPONSE : values[k]}`).join('\n\n');
}
