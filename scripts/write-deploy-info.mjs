import { writeFileSync } from 'node:fs';

const commit = process.env.COMMIT_REF;
if (process.env.NETLIFY === 'true' && process.env.CONTEXT === 'production' && /^[0-9a-f]{40}$/i.test(commit || '')) {
    writeFileSync('dist/deploy-info.json', JSON.stringify({ commit }) + '\n');
}
