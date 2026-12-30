import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

// base './' = relative paths, so the app works at https://<account>.github.io/<repo>/ and anywhere else.
// VITE_APP_VERSION = the version of package.json, shown in error reports (src/ui/config.ts).
export default defineConfig({ base: './', plugins: [preact()], define: { 'import.meta.env.VITE_APP_VERSION': JSON.stringify(process.env.npm_package_version ?? 'dev') } });
