// The package is ESM for Vite, while the existing offline QA loader is CJS.
// Load original TypeScript test files through that loader, not Node's ESM entry loader.
require('../lib/comprehensive-exam-assistant.test.ts');
require('../lib/matrix-validation.test.ts');
require('../lib/exam-rules.test.ts');
