import {defineConfig} from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({isSsrBuild})=>({
  plugins:[react()],publicDir:isSsrBuild?false:'public',
  define:{'import.meta.env.VITE_SCHOOL_AUTH_MODE':JSON.stringify('password')},
  build:{outDir:'dist/client',manifest:!isSsrBuild,rollupOptions:isSsrBuild?{}:{input:"src/entry-client.tsx"}}
}))
