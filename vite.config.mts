import { defineConfig } from 'vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import sbom from 'rollup-plugin-sbom'

export default defineConfig({
  plugins: [
    tanstackRouter({
      target: 'react',
      autoCodeSplitting: true,
      routesDirectory: './routes',
      generatedRouteTree: './routeTree.gen.ts',
    }),
    react(),
    tailwindcss(),
    // CycloneDX SBOM of the modules actually bundled into dist/client. Its
    // libraries are devDependencies, so an npm-level SBOM would miss them.
    // Written under a dot directory, which express.static refuses to serve:
    // it ships in the release tarball for SBOM tools, not to browsers.
    sbom({
      specVersion: '1.6',
      outDir: '.sbom',
      outFilename: 'client.cdx',
      includeWellKnown: false,
      saveTimestamp: false,
    }),
  ],

  root: 'src/client',

  // Relative assets work both locally and under an Open OnDemand base path.
  base: './',

  server: {
    // Proxy only the real REST mount (/api/v1, see server/app.ts). A bare
    // '/api' prefix also matches Vite's own dev-server module requests for
    // src/client/api/*.ts (root is 'src/client', so that directory serves
    // at /api/*.ts) and would hijack them to the Express backend, 404ing
    // every import from the client's api/ folder.
    proxy: {
      '/api/v1': 'http://localhost:3000',
    },
  },

  build: {
    outDir: '../../dist/client',
    emptyOutDir: true,
  },
})
