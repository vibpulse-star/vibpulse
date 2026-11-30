import { defineCloudflareConfig } from '@opennextjs/cloudflare';

// `npm run build` runs the OpenNext build, which would call `npm run build` again.
// Point it at the plain Next.js build so it does not loop.
export default { ...defineCloudflareConfig(), buildCommand: 'npm run build:next' };
