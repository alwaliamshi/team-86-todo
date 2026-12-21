import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'firebase-auth',
              test: /[\\/]node_modules[\\/](?:@firebase[\\/]auth|firebase[\\/]auth)[\\/]/,
            },
            {
              name: 'firebase-firestore',
              test: /[\\/]node_modules[\\/](?:@firebase[\\/]firestore|firebase[\\/]firestore)[\\/]/,
            },
            {
              name: 'firebase-core',
              test: /[\\/]node_modules[\\/]@firebase[\\/](?:app|component|logger|util)[\\/]/,
            },
          ],
        },
      },
    },
  },
})
