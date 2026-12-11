import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT_DIR = resolve(__dirname, '..');
const RELEASE_DIR = resolve(ROOT_DIR, 'release');
const ELECTRON_BUILDER_CLI = resolve(ROOT_DIR, 'node_modules/electron-builder/cli.js');
const VITE_CLI = resolve(ROOT_DIR, 'node_modules/vite/bin/vite.js');
const MIN_INSTALLER_BYTES = 50 * 1024 * 1024; // 50 MB guard against truncated 189 KB stubs
// Mac Intel (x64) & Apple Silicon (arm64): satu DMG per arsitektur.
const MAC_ARCHS = ['x64', 'arm64'];

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf-8'));
}

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

function runNodeScript(scriptPath, args, envOverrides = {}) {
  const result = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: ROOT_DIR,
    stdio: 'inherit',
    env: { ...process.env, ...envOverrides }
  });
  return result.status ?? 1;
}

function runElectronBuilder(args, envOverrides = {}) {
  return runNodeScript(__filename, ['--eb-cli', ...args], envOverrides);
}

/**
 * Guard OS platform requirements (macOS .dmg requires darwin host).
 */
function assertPlatformCompatibility(target) {
  if (target === 'mac' && process.platform !== 'darwin') {
    console.error('\n[Dist] Build installer macOS (.dmg x64 & arm64) tidak dapat dijalankan di OS ' + process.platform + '.');
    console.error('[Dist] Apple Disk Image (.dmg) membutuhkan tool bawaan macOS (hdiutil).');
    console.error('[Dist] Cara termudah dari Windows (tanpa perlu install Git/Node.js di MacBook klien):');
    console.error('       1. Push kode ke GitHub');
    console.error('       2. Buka tab Actions -> "Build Installers (macOS DMG & Windows EXE)" -> klik "Run workflow" (pilih platform: mac)');
    console.error('       3. Download artifact DMG sesuai chip Mac klien (Intel = x64, Apple M1/M2/M3/M4 = arm64).\n');
    process.exit(1);
  }
}

/**
 * Ensure .env exists in root so electron-builder extraResources does not fail in CI.
 */
function ensureEnvResourceExists() {
  const envPath = resolve(ROOT_DIR, '.env');
  if (!existsSync(envPath)) {
    writeFileSync(envPath, '# Generated default empty .env for packaging\n', 'utf-8');
    console.log('[Dist] File .env tidak ditemukan; membuat placeholder .env untuk extraResources.');
  }
}

/**
 * Terminate lingering app processes and unmount stale DMG volumes that lock release files.
 */
function releaseFileLocks(target, productName) {
  if (target === 'win' && process.platform === 'win32') {
    spawnSync('taskkill', ['/F', '/IM', `${productName}.exe`], { stdio: 'ignore' });
    return;
  }

  if (target === 'mac' && process.platform === 'darwin') {
    spawnSync('pkill', ['-f', productName], { stdio: 'ignore' });
    if (existsSync('/Volumes')) {
      for (const vol of readdirSync('/Volumes')) {
        if (vol.startsWith(productName)) {
          spawnSync('hdiutil', ['detach', `/Volumes/${vol}`, '-force'], { stdio: 'ignore' });
        }
      }
    }
  }
}

/**
 * Remove stale partial installer artifacts while keeping unpacked dir only if requested.
 */
function cleanStaleInstallerArtifacts({ includeArchive = true } = {}) {
  if (!existsSync(RELEASE_DIR)) return;

  for (const entry of readdirSync(RELEASE_DIR)) {
    const fullPath = resolve(RELEASE_DIR, entry);
    const isArchive = entry.endsWith('.nsis.7z') || entry.endsWith('.nsis');
    const isInstallerArtifact =
      entry.endsWith('.exe') ||
      entry.endsWith('.dmg') ||
      entry.endsWith('.zip') ||
      entry.endsWith('.blockmap') ||
      entry === 'builder-debug.yml' ||
      entry === 'latest.yml' ||
      entry === 'latest-mac.yml' ||
      (includeArchive && isArchive);

    if (isInstallerArtifact) {
      try {
        rmSync(fullPath, { recursive: true, force: true });
      } catch (err) {
        console.warn(`[Dist] Peringatan saat membersihkan ${entry}:`, err.message);
      }
    }
  }
}

/**
 * Verify better-sqlite3 N-API prebuild exists for the target platform/arch,
 * or invoke electron-builder install-app-deps as fallback.
 */
function ensureNativeDependencies(target) {
  const platform = target === 'win' ? 'win32' : 'darwin';
  const archs = target === 'win' ? ['x64'] : MAC_ARCHS;

  for (const arch of archs) {
    const prebuildFile = resolve(ROOT_DIR, 'node_modules/better-sqlite3/prebuilds', `${platform}-${arch}.node`);

    if (existsSync(prebuildFile)) {
      console.log(`[Dist] Prebuild native better-sqlite3 (${platform}-${arch}) terverifikasi.`);
      continue;
    }

    console.log(`[Dist] Menyelaraskan native module untuk ${platform}-${arch}...`);
    const code = runNodeScript(ELECTRON_BUILDER_CLI, [
      'install-app-deps',
      `--platform=${platform}`,
      `--arch=${arch}`
    ]);
    if (code !== 0) {
      console.warn('[Dist] install-app-deps selesai dengan peringatan; melanjutkan proses packaging.');
    }
  }
}

/**
 * Locate and validate final installer artifact size (> 50 MB).
 */
function verifyOutputArtifact(target) {
  if (!existsSync(RELEASE_DIR)) {
    throw new Error('Folder release/ tidak ditemukan setelah build.');
  }

  const ext = target === 'win' ? '.exe' : '.dmg';
  const files = readdirSync(RELEASE_DIR).filter(
    (f) => f.endsWith(ext) && !f.includes('__uninstaller')
  );

  if (files.length === 0) {
    throw new Error(`File installer (${ext}) tidak ditemukan di ${RELEASE_DIR}.`);
  }

  // macOS: wajib ada DMG untuk setiap arsitektur (Intel x64 & Apple Silicon arm64).
  if (target === 'mac') {
    const missing = MAC_ARCHS.filter((arch) => !files.some((f) => f.endsWith(`-${arch}${ext}`)));
    if (missing.length > 0) {
      throw new Error(`DMG untuk arsitektur ${missing.join(', ')} tidak ditemukan di ${RELEASE_DIR}.`);
    }
  }

  console.log(`\n[Dist] SUKSES! Installer siap didistribusikan:`);
  for (const file of files) {
    const installerPath = resolve(RELEASE_DIR, file);
    const sizeBytes = statSync(installerPath).size;
    const sizeMb = (sizeBytes / (1024 * 1024)).toFixed(2);

    if (sizeBytes < MIN_INSTALLER_BYTES) {
      throw new Error(
        `Installer ${file} terpotong (${sizeMb} MB, kemungkinan terkunci antivirus/proses lain).`
      );
    }

    console.log(`       File   : ${installerPath}`);
    console.log(`       Ukuran : ${sizeMb} MB`);
  }
  console.log('');
}

async function main() {
  const rawTarget = (process.argv[2] || '').toLowerCase();
  const target = rawTarget === 'mac' || rawTarget === 'darwin' ? 'mac' : 'win';

  assertPlatformCompatibility(target);

  const builderConfig = readJson(resolve(ROOT_DIR, 'electron-builder.json'));
  const productName = builderConfig.productName || 'Teras Photobooth';

  console.log(`[Dist] Memulai build installer (${target.toUpperCase()}) untuk "${productName}"...`);

  releaseFileLocks(target, productName);
  cleanStaleInstallerArtifacts({ includeArchive: true });
  ensureEnvResourceExists();
  ensureNativeDependencies(target);

  console.log('[Dist] Menjalankan Vite production build...');
  const viteExit = runNodeScript(VITE_CLI, ['build']);
  if (viteExit !== 0) {
    process.exit(viteExit);
  }

  // --publish never: di CI electron-builder otomatis mencoba upload ke GitHub Releases
  // (butuh GH_TOKEN). Installer cukup diambil dari folder release/ / artifact workflow.
  const builderArgs = [
    ...(target === 'win' ? ['--win'] : ['--mac', ...MAC_ARCHS.map((arch) => `--${arch}`)]),
    '--publish',
    'never'
  ];
  const builderEnv = { CSC_IDENTITY_AUTO_DISCOVERY: 'false' };

  console.log('[Dist] Mengemas aplikasi & membuat installer...');
  let builderExit = runElectronBuilder(builderArgs, builderEnv);

  // Coba ulang dari folder hasil packaging hanya untuk Windows (lock sementara antivirus).
  // macOS membangun 2 arsitektur sekaligus, jadi --prepackaged satu folder tidak cocok di sana.
  const unpackedDir = resolve(RELEASE_DIR, 'win-unpacked');
  const unpackedEntry = resolve(unpackedDir, `${productName}.exe`);
  if (target === 'win' && builderExit !== 0 && existsSync(unpackedEntry)) {
    console.warn('[Dist] Tahap pengemasan installer gagal (kemungkinan lock sementara antivirus). Mencoba ulang...');
    await sleep(2500);
    cleanStaleInstallerArtifacts({ includeArchive: false });
    builderExit = runElectronBuilder(
      [...builderArgs, '--prepackaged', unpackedDir],
      builderEnv
    );
  }

  if (builderExit !== 0) {
    console.error(`[Dist] electron-builder gagal dengan kode ${builderExit}.`);
    process.exit(builderExit);
  }

  verifyOutputArtifact(target);
}

if (process.argv[2] === '--eb-cli') {
  const require = createRequire(import.meta.url);
  try {
    const { WineVmManager } = require('../node_modules/app-builder-lib/out/vm/WineVm.js');
    const { UninstallerReader } = require('../node_modules/app-builder-lib/out/targets/nsis/nsisUtil.js');
    const origExec = WineVmManager.prototype.exec;
    WineVmManager.prototype.exec = async function patchedExec(file, args, options) {
      try {
        return await origExec.call(this, file, args, options);
      } catch (err) {
        if (
          process.platform === 'win32' &&
          typeof file === 'string' &&
          file.endsWith('.exe') &&
          Array.isArray(args) &&
          args.length === 0
        ) {
          const uninstallerPath = resolve(dirname(file), `${basename(file, 'exe')}__uninstaller.exe`);
          console.log('[Dist] Smart App Control memblokir eksekusi stub uninstaller; mengekstrak uninstaller via UninstallerReader...');
          await UninstallerReader.exec(file, uninstallerPath);
          return '';
        }
        throw err;
      }
    };
  } catch (hookErr) {
    console.warn('[Dist] Peringatan hook UninstallerReader:', hookErr.message);
  }
  process.argv.splice(2, 1);
  require('../node_modules/electron-builder/cli.js');
} else {
  main().catch((err) => {
    console.error('[Dist] Build gagal:', err.message);
    process.exit(1);
  });
}
