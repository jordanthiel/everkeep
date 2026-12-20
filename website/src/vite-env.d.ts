/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_STRIPE_PAYMENT_LINK?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

declare module 'sql.js/dist/sql-wasm-browser.js' { import init from 'sql.js'; export default init }
