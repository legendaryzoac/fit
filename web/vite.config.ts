import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { execSync } from 'node:child_process'

/** The commit this build came from, for bug reports. CI sets GITHUB_SHA;
 * a local build asks git, and anything else reads as "dev". */
function commitSha(): string {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 7)
  try {
    return execSync('git rev-parse --short=7 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim()
  } catch {
    return 'dev'
  }
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      // We ship our own public/manifest.webmanifest
      manifest: false,
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,webmanifest,woff2}'],
        // Fonts ship every script; only the latin upright faces are precached
        globIgnores: ['**/*-{cyrillic,cyrillic-ext,greek,latin-ext,vietnamese}-*', '**/*-italic.*', '**/instrument-sans-*-{standard,wdth}-*'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        // Never cache API responses in the SW — the app layer handles
        // offline reads via localStorage
        runtimeCaching: [],
      },
    }),
  ],
  // amazon-cognito-identity-js expects Node's `global`
  define: {
    global: 'globalThis',
    __APP_VERSION__: JSON.stringify(commitSha()),
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  server: {
    // Local dev talks to the deployed API through the real CloudFront distro
    proxy: {
      '/api': { target: 'https://fit.zackwithers.com', changeOrigin: true },
    },
  },
})
