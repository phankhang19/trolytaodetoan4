import tseslint from 'typescript-eslint';
// The full legacy application is retained; use TypeScript for semantic checks.
// Do not apply Next.js-specific rules to the migrated React project.
export default tseslint.config(
  { ignores: ['app/applet/**', '_original_zip18/**', '_migration_backup/**', '.aistudio/**', 'dist/**', 'node_modules/**', 'runtime-data/**', 'server-bank/**', 'qa-v6/**'] },
  { files: ['**/*.{ts,tsx,mjs,js}'], languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } }, linterOptions: { reportUnusedDisableDirectives: 'off' }, rules: { 'no-debugger': 'error', 'no-dupe-keys': 'error' } }
);
