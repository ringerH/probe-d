const { spawn, execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const EXE_PATH = path.resolve(__dirname, '..', 'dist', 'telemetry-tool.exe');
const DB_PATH = path.resolve(__dirname, '..', 'telemetry.db');

// Ensure database is clean before starting
if (fs.existsSync(DB_PATH)) {
  fs.unlinkSync(DB_PATH);
  console.log('Cleared existing telemetry.db database.');
}

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function runTraffic() {
  console.log('\n--- Generating Traffic ---');
  
  // 1. Hit Express mock endpoints
  console.log('Sending requests to Express application (Port 3000)...');
  
  // 10 requests to GET /
  for (let i = 0; i < 10; i++) {
    await fetch('http://localhost:3000/').catch(() => {});
  }
  
  // 5 requests to GET /users/:id
  for (let i = 1; i <= 5; i++) {
    await fetch(`http://localhost:3000/users/${i}`).catch(() => {});
  }
  
  // 3 requests to GET /slow (should take ~250ms)
  for (let i = 0; i < 3; i++) {
    await fetch('http://localhost:3000/slow').catch(() => {});
  }
  
  // 2 requests to GET /error (returns 500)
  for (let i = 0; i < 2; i++) {
    await fetch('http://localhost:3000/error').catch(() => {});
  }
  
  // 2. Hit FastAPI mock endpoints
  console.log('Sending requests to FastAPI application (Port 8000)...');
  
  // 10 requests to GET /
  for (let i = 0; i < 10; i++) {
    await fetch('http://localhost:8000/').catch(() => {});
  }
  
  // 5 requests to GET /users/{user_id}
  for (let i = 1; i <= 5; i++) {
    await fetch(`http://localhost:8000/users/${i}`).catch(() => {});
  }
  
  // 3 requests to GET /slow (should take ~250ms)
  for (let i = 0; i < 3; i++) {
    await fetch('http://localhost:8000/slow').catch(() => {});
  }
  
  // 2 requests to GET /error (returns 500)
  for (let i = 0; i < 2; i++) {
    await fetch('http://localhost:8000/error').catch(() => {});
  }

  console.log('Traffic generation complete. Waiting 3 seconds for fire-and-forget telemetry pipelines to settle...');
  await sleep(3000);
}

async function main() {
  console.log('Starting verification process...');
  console.log(`Executable binary path: ${EXE_PATH}`);
  
  if (!fs.existsSync(EXE_PATH)) {
    console.error(`Binary not found at ${EXE_PATH}. Build it first!`);
    process.exit(1);
  }

  // A. Start Daemon
  console.log('A. Launching Daemon via compiled binary...');
  const daemonProcess = spawn(EXE_PATH, ['start-daemon', '-p', '9090'], {
    stdio: 'inherit',
    detached: false
  });
  
  await sleep(2000); // Wait for daemon to initialize

  // B. Start Express App
  console.log('B. Starting Express mock app...');
  const expressProcess = spawn('node', [path.resolve(__dirname, 'express-app.js')], {
    stdio: 'inherit'
  });
  
  // C. Start FastAPI App
  console.log('C. Starting FastAPI mock app...');
  const fastapiProcess = spawn('python', [path.resolve(__dirname, 'fastapi-app.py')], {
    stdio: 'inherit'
  });

  await sleep(8000); // Wait for servers to spin up (FastAPI can be slow to start)

  try {
    // D. Run traffic generator
    await runTraffic();
  } catch (err) {
    console.error('Error running traffic:', err);
  } finally {
    // E. Kill mock app processes
    console.log('\nKilling mock servers...');
    expressProcess.kill();
    fastapiProcess.kill();
    daemonProcess.kill();
    
    await sleep(1500); // Wait for processes to exit
  }

  // F. Execute Analyser commands using binary
  console.log('\n--- F. Testing CLI latency degradation analysis ---');
  try {
    execSync(`"${EXE_PATH}" analyze --latency --threshold 200`, { stdio: 'inherit' });
  } catch (e) {
    console.error('Latency analysis failed:', e.message);
  }

  console.log('\n--- G. Testing CLI route error analysis ---');
  try {
    execSync(`"${EXE_PATH}" analyze --errors`, { stdio: 'inherit' });
  } catch (e) {
    console.error('Error analysis failed:', e.message);
  }
  
  console.log('\n--- H. Testing CLI combined analysis ---');
  try {
    execSync(`"${EXE_PATH}" analyze --threshold 200`, { stdio: 'inherit' });
  } catch (e) {
    console.error('Combined analysis failed:', e.message);
  }

  console.log('\n✅ Verification process finished.');
}

main();
