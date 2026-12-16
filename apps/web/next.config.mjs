/**
 * Browser bundling notes (measured, see docs/web-report.md):
 * - `@shadowpass/client` core is browser-compatible but pulls in snarkjs,
 *   circomlibjs and @stellar/stellar-sdk. It is only ever loaded through
 *   dynamic import() from client components, so the landing page ships none
 *   of it, and the 1.8MB wasm + 5.0MB zkey proving parameters are fetched
 *   lazily from /circuits/ on first proof.
 * - snarkjs/circomlibjs reference Node builtins (fs, path, ...) in code paths
 *   the browser never takes; webpack fallbacks stub them out.
 * - The client SDK's pool module uses the global `Buffer`; the `buffer`
 *   package provides it in the browser.
 * - Webpack (not Turbopack) is used because these fallbacks/ProvidePlugin
 *   settings are webpack-specific: `next build --webpack`.
 *
 * @type {import('next').NextConfig}
 */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ["@shadowpass/client"],
  webpack: (config, { isServer, webpack }) => {
    if (!isServer) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        path: false,
        net: false,
        tls: false,
        child_process: false,
        worker_threads: false,
        buffer: "buffer/",
      };
      config.plugins.push(
        new webpack.ProvidePlugin({
          Buffer: ["buffer", "Buffer"],
          process: "process/browser",
        }),
      );
    }
    // snarkjs ships .wasm helpers it loads by URL; never try to bundle them.
    config.module.rules.push({ test: /\.wasm$/, type: "asset/resource" });
    return config;
  },
};

export default nextConfig;
