import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import { fileURLToPath } from 'url'
import { visualizer } from 'rollup-plugin-visualizer'
import { ViteImageOptimizer } from 'vite-plugin-image-optimizer';
import { vitePrerenderPlugin } from 'vite-prerender-plugin'
import * as fs from "node:fs";

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
    base: '/',
    plugins: [
        react(),
        vitePrerenderPlugin({
            renderTarget: '#root',
            prerenderScript: path.resolve(__dirname, 'src/prerender.tsx'),
            additionalPrerenderRoutes: [
                '/',
                '/about',
                '/products',
                '/certifications',
                '/farm',
                '/sustainability',
                '/vision',
                '/contact',
                '/privacy-policy',
                '/cookie-policy',
                '/terms',
                '/news',
                '/faq',
                '/executive-team',
                '/about/our-story',
                '/trace',
                '/processing',
                '/processing/facility-flowchart',
                '/accessibility',
                '/blog',
                '/invest',
                '/farm-os-teaser',
                '/wholesale',
                '/partners',
                '/community',
            ],
        }),
        visualizer({
            open: false,
            gzipSize: true,
            brotliSize: true,
        }),
        ViteImageOptimizer({
            jpg: {
                quality: 80,
            },
            png: {
                quality: 80,
            },
            webp: {
                quality: 80,
            },
        }),
        {
            name: 'remove-redirects',
            closeBundle() {
                const redirectsPath = path.resolve(__dirname, 'dist/_redirects')
                if (fs.existsSync(redirectsPath)) {
                    fs.unlinkSync(redirectsPath)
                    console.log('Removed dist/_redirects to prevent asset conflicts')
                }
            }
        },
        {
            // The prerender plugin leaves the Node process alive after the build
            // completes (diagnosed 2026-12-05: removing it lets the build exit in
            // 16.5s; Firebase was ruled out). This forces a clean exit once
            // Rollup has written every file. closeBundle runs after generateBundle
            // and after all files are on disk, so no work is skipped. Do not remove
            // without re-testing that `npm run build` exits on its own.
            name: 'force-exit-after-build',
            closeBundle() {
                process.exit(0);
            },
        }
    ],
    server: {
        host: true,
        // Add proxy configuration for API
        proxy: {
            '/api': {
                target: 'http://localhost:8888',
                changeOrigin: true,
                rewrite: (path) => path.replace(/^\/api/, '/.netlify/functions'),
                // Don't fail if the target is not available
                configure: (proxy, options) => {
                    proxy.on('error', (err, req, res) => {
                        console.log('Proxy error - using mock data instead');
                    });
                },
            },
        },
    },
    define: {
        'process.env': {}
    },
    assetsInclude: ['**/*.jpg', '**/*.JPG', '**/*.png', '**/*.svg', '**/*.webp', '**/*.mp4'],
    resolve: {
        alias: {
            '@': path.resolve(__dirname, './src'),
            '~': path.resolve(__dirname, './public'),
            '@pages': path.resolve(__dirname, './src/pages'),
        }
    },
    optimizeDeps: {
        include: [
            'tailwindcss',
            'autoprefixer',
            'react',
            'react-dom',
            'react-router-dom',
            'date-fns',
            'leaflet', 'react-leaflet'
        ],
        exclude: ['js-big-decimal']
    },
    css: {
        postcss: './postcss.config.cjs',
        devSourcemap: false,
        modules: {
            localsConvention: 'camelCase'
        }
    },
    build: {
        outDir: 'dist',
        chunkSizeWarningLimit: 1500,
        assetsInlineLimit: 4096,
        minify: 'terser',
        terserOptions: {
            compress: {
                drop_console: true,
                drop_debugger: true,
            },
            format: {
                comments: false
            }
        },
        rollupOptions: {
            output: {
                manualChunks: {
                    react: ['react', 'react-dom', 'react-router-dom'],
                    animations: ['framer-motion'],
                    i18n: ['i18next', 'react-i18next'],
                    icons: ['react-icons/fa', 'react-icons/gi'],
                    vendor: ['lodash', 'date-fns'],
                    charts: ['recharts'],
                },
                assetFileNames: 'assets/[name]-[hash][extname]',
                entryFileNames: 'assets/[name]-[hash].js',
                chunkFileNames: 'assets/[name]-[hash].js'
            }
        }
    },
})
