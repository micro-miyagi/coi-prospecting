import { createRequire } from "node:module";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build as esbuild } from "esbuild";
import esbuildPluginPino from "esbuild-plugin-pino";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { promisify } from "node:util";

// Plugins (e.g. 'esbuild-plugin-pino') may use `require` to resolve dependencies
globalThis.require = createRequire(import.meta.url);

const artifactDir = path.dirname(fileURLToPath(import.meta.url));
const execFileAsync = promisify(execFile);
const packageRequire = createRequire(import.meta.url);

async function buildIdentifier() {
  const rendererInputs = [
    "build.mjs",
    "package.json",
    "../../package.json",
    "../../pnpm-lock.yaml",
    "src/lib/coi-pdf-renderer.ts",
    "src/lib/coi-pdf-renderer-page-runner.mjs",
    "src/lib/coi-pdf-structured-reader.ts",
    "src/lib/coi-pdf-structured-page-runner.mjs",
    "src/lib/coi-pdf-structured-reader-smoke.ts",
    "src/lib/coi-pdf-structured-reader-smoke-runner.ts",
    "src/lib/coi-pdf-renderer-build-info.ts",
    "src/lib/coi-pdf-renderer-smoke.ts",
    "src/lib/coi-pdf-renderer-smoke-runner.ts",
    "src/lib/coi-pdf-renderer-readiness.ts",
    "src/reserved-vm.ts",
  ];
  const sourceHash = createHash("sha256");
  for (const input of rendererInputs) {
    sourceHash.update(input);
    sourceHash.update(await readFile(path.resolve(artifactDir, input)));
  }
  const rendererTreeHash = sourceHash.digest("hex").slice(0, 12);
  try {
    const { stdout: revision } = await execFileAsync("git", ["rev-parse", "--short=12", "HEAD"], {
      cwd: artifactDir,
    });
    const { stdout: changes } = await execFileAsync("git", ["status", "--porcelain"], {
      cwd: artifactDir,
    });
    return `${revision.trim()}-${rendererTreeHash}${changes.trim() ? "-dirty" : ""}`;
  } catch {
    return `unknown-${rendererTreeHash}`;
  }
}

async function packageManifestPath(packageName, resolver) {
  try {
    return resolver.resolve(`${packageName}/package.json`);
  } catch (error) {
    if (error?.code !== "ERR_PACKAGE_PATH_NOT_EXPORTED") throw error;
  }
  let directory = path.dirname(resolver.resolve(packageName));
  for (let depth = 0; depth < 5; depth += 1) {
    const candidate = path.join(directory, "package.json");
    try {
      await readFile(candidate);
      return candidate;
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
      directory = path.dirname(directory);
    }
  }
  throw new Error(`Could not locate package.json for renderer runtime package ${packageName}.`);
}

async function copyPackageIntoArtifact(packageName, distDir, resolver = packageRequire) {
  const packageJson = await packageManifestPath(packageName, resolver);
  const source = path.dirname(packageJson);
  const target = path.join(distDir, "node_modules", ...packageName.split("/"));
  await cp(source, target, { recursive: true, force: true });
  return {
    manifest: JSON.parse(await readFile(packageJson, "utf8")),
    resolver: createRequire(packageJson),
  };
}

async function copyRendererRuntime(distDir) {
  const pdfjs = await copyPackageIntoArtifact("pdfjs-dist", distDir);
  const canvas = await copyPackageIntoArtifact("@napi-rs/canvas", distDir);
  const runtimePackages = [
    ...Object.keys(pdfjs.manifest.optionalDependencies ?? {}).map((name) => ({
      name,
      resolver: pdfjs.resolver,
    })),
    ...Object.keys(canvas.manifest.optionalDependencies ?? {}).map((name) => ({
      name,
      resolver: canvas.resolver,
    })),
  ];
  for (const { name: packageName, resolver } of runtimePackages) {
    try {
      await copyPackageIntoArtifact(packageName, distDir, resolver);
    } catch (error) {
      // Optional packages for other platforms/libc variants are intentionally
      // absent. The packaged smoke command below loads the selected platform
      // binding and fails the build if no usable native package was copied.
      if (error?.code === "MODULE_NOT_FOUND") continue;
      throw error;
    }
  }
}

function cleanRendererEnvironment(home) {
  return {
    HOME: home,
    LD_LIBRARY_PATH: "",
    NODE_ENV: "production",
    NODE_PATH: "",
    PATH: "/nonexistent",
    TMPDIR: home,
  };
}

async function testPackagedRendererArtifact(distDir) {
  const directory = await mkdtemp(path.join(tmpdir(), "coi-renderer-package-"));
  const packagedDist = path.join(directory, "dist");
  const smokeBundle = path.join(packagedDist, "coi-pdf-renderer-smoke.mjs");
  const structuredSmokeBundle = path.join(packagedDist, "coi-pdf-structured-reader-smoke.mjs");
  try {
    // Running the copied closure from /tmp proves this command does not resolve
    // source files, workspace dependencies, PATH tools, or development paths.
    await cp(distDir, packagedDist, { recursive: true, force: true });
    await execFileAsync(process.execPath, [smokeBundle], {
      cwd: packagedDist,
      env: cleanRendererEnvironment(directory),
      timeout: 120_000,
    });
    await execFileAsync(process.execPath, [structuredSmokeBundle], {
      cwd: packagedDist,
      env: cleanRendererEnvironment(directory),
      timeout: 120_000,
    });

    // The identical packaged command must report infrastructure absence when a
    // required bundled component is removed; this is the worker deferral path.
    await rm(path.join(packagedDist, "node_modules", "@napi-rs", "canvas"), {
      recursive: true,
      force: true,
    });
    try {
      await execFileAsync(process.execPath, [smokeBundle], {
        cwd: packagedDist,
        env: cleanRendererEnvironment(directory),
        timeout: 120_000,
      });
      throw new Error("Packaged renderer smoke unexpectedly passed without @napi-rs/canvas.");
    } catch (error) {
      const output = error instanceof Error
        ? `${error.message}\n${String(error.stderr ?? "")}`
        : String(error);
      if (!/packaged COI PDF renderer is unavailable/i.test(output)) throw error;
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function buildAll() {
  const distDir = path.resolve(artifactDir, "dist");
  await rm(distDir, { recursive: true, force: true });
  const rendererBuildId = await buildIdentifier();
  console.log(`Building COI renderer artifact ${rendererBuildId}.`);

  await esbuild({
    entryPoints: {
      index: path.resolve(artifactDir, "src/index.ts"),
      worker: path.resolve(artifactDir, "src/worker-cli.ts"),
      "reserved-vm": path.resolve(artifactDir, "src/reserved-vm.ts"),
      "coi-pdf-renderer-smoke": path.resolve(
        artifactDir,
        "src/lib/coi-pdf-renderer-smoke-runner.ts",
      ),
      "coi-pdf-structured-reader-smoke": path.resolve(
        artifactDir,
        "src/lib/coi-pdf-structured-reader-smoke-runner.ts",
      ),
      "coi-pdf-renderer-page-runner": path.resolve(
        artifactDir,
        "src/lib/coi-pdf-renderer-page-runner.mjs",
      ),
      "coi-pdf-structured-page-runner": path.resolve(
        artifactDir,
        "src/lib/coi-pdf-structured-page-runner.mjs",
      ),
    },
    platform: "node",
    bundle: true,
    format: "esm",
    outdir: distDir,
    outExtension: { ".js": ".mjs" },
    logLevel: "info",
    // Some packages may not be bundleable, so we externalize them, we can add more here as needed.
    // Some of the packages below may not be imported or installed, but we're adding them in case they are in the future.
    // Examples of unbundleable packages:
    // - uses native modules and loads them dynamically (e.g. sharp)
    // - use path traversal to read files (e.g. @google-cloud/secret-manager loads sibling .proto files)
    external: [
      "*.node",
      "sharp",
      "better-sqlite3",
      "sqlite3",
      "canvas",
      "@napi-rs/canvas",
      "pdfjs-dist",
      "pdfjs-dist/*",
      "bcrypt",
      "argon2",
      "fsevents",
      "re2",
      "farmhash",
      "xxhash-addon",
      "bufferutil",
      "utf-8-validate",
      "ssh2",
      "cpu-features",
      "dtrace-provider",
      "isolated-vm",
      "lightningcss",
      "pg-native",
      "oracledb",
      "mongodb-client-encryption",
      "nodemailer",
      "handlebars",
      "knex",
      "typeorm",
      "protobufjs",
      "onnxruntime-node",
      "@tensorflow/*",
      "@prisma/client",
      "@mikro-orm/*",
      "@grpc/*",
      "@swc/*",
      "@aws-sdk/*",
      "@azure/*",
      "@opentelemetry/*",
      "@google-cloud/*",
      "@google/*",
      "googleapis",
      "firebase-admin",
      "@parcel/watcher",
      "@sentry/profiling-node",
      "@tree-sitter/*",
      "aws-sdk",
      "classic-level",
      "dd-trace",
      "ffi-napi",
      "grpc",
      "hiredis",
      "kerberos",
      "leveldown",
      "miniflare",
      "mysql2",
      "newrelic",
      "odbc",
      "piscina",
      "realm",
      "ref-napi",
      "rocksdb",
      "sass-embedded",
      "sequelize",
      "serialport",
      "snappy",
      "tinypool",
      "usb",
      "workerd",
      "wrangler",
      "zeromq",
      "zeromq-prebuilt",
      "playwright",
      "puppeteer",
      "puppeteer-core",
      "electron",
    ],
    sourcemap: "linked",
    define: {
      __COI_RENDERER_BUILD_ID__: JSON.stringify(rendererBuildId),
    },
    plugins: [
      // pino relies on workers to handle logging, instead of externalizing it we use a plugin to handle it
      esbuildPluginPino({ transports: ["pino-pretty"] })
    ],
    // Make sure packages that are cjs only (e.g. express) but are bundled continue to work in our esm output file
    banner: {
      js: `import { createRequire as __bannerCrReq } from 'node:module';
import __bannerPath from 'node:path';
import __bannerUrl from 'node:url';

globalThis.require = __bannerCrReq(import.meta.url);
globalThis.__filename = __bannerUrl.fileURLToPath(import.meta.url);
globalThis.__dirname = __bannerPath.dirname(globalThis.__filename);
    `,
    },
  });

  await copyRendererRuntime(distDir);
  await testPackagedRendererArtifact(distDir);
  console.log(`COI PDF renderer packaged smoke test passed (${rendererBuildId}).`);
}

buildAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
