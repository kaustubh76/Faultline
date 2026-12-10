// The build stamp the page shows in its footer ("Build 3f9c2a1"): a hash of the bundle itself,
// so it changes exactly when the code changes and you can tell a fresh deploy from a cached one.
import { createHash } from 'node:crypto';

const PLACEHOLDER = '__FAULTLINE_BUILD_ID__';
export const define = { __FAULTLINE_BUILD__: JSON.stringify(PLACEHOLDER) };

export function stamp(code) {
  const id = createHash('sha256').update(code).digest('hex').slice(0, 7);
  return { id, code: code.split(PLACEHOLDER).join(id) };
}
