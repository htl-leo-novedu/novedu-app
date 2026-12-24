// Stands in for `node:zlib`, which just-bash imports for gzip and which no browser has
// (`turbopack.resolveAlias` in next.config.ts). Everything else in the shell works.

function unavailable(): never {
  throw new Error("gzip is not available on the robot");
}

export const gzipSync = unavailable;
export const gunzipSync = unavailable;
export const constants = {};
