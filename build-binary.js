const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const distDir = path.resolve(__dirname, 'dist');
if (!fs.existsSync(distDir)) {
  fs.mkdirSync(distDir);
}

try {
  console.log('1. Bundling application with esbuild...');
  execSync('npx esbuild cli.js --bundle --platform=node --target=node24 --external:node:sqlite --outfile=dist/telemetry-tool.js', { stdio: 'inherit' });

  console.log('2. Creating SEA config...');
  const seaConfig = {
    main: 'dist/telemetry-tool.js',
    output: 'dist/sea-prep.blob',
    disableSentinel: true
  };
  fs.writeFileSync(path.join(distDir, 'sea-config.json'), JSON.stringify(seaConfig, null, 2));

  console.log('3. Generating SEA prep blob...');
  execSync('node --experimental-sea-config dist/sea-config.json', { stdio: 'inherit' });

  console.log('4. Copying node executable...');
  const nodePath = process.execPath;
  const exePath = path.join(distDir, 'telemetry-tool.exe');
  fs.copyFileSync(nodePath, exePath);
  console.log(`   Copied ${nodePath} to ${exePath}`);

  console.log('5. Injecting blob into executable using postject...');
  // Inject the blob using postject
  const postjectCmd = `npx postject "${exePath}" NODE_SEA_BLOB "dist/sea-prep.blob" --sentinel-fuse NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2`;
  execSync(postjectCmd, { stdio: 'inherit' });

  console.log('6. Cleaning up temporary build artifacts...');
  try {
    fs.unlinkSync(path.join(distDir, 'sea-config.json'));
    fs.unlinkSync(path.join(distDir, 'sea-prep.blob'));
  } catch (e) {
    // Ignore cleanup errors
  }

  console.log('\n🎉 Single Executable Binary built successfully: dist/telemetry-tool.exe\n');
} catch (error) {
  console.error('\n❌ Build failed:', error.message);
  process.exit(1);
}
