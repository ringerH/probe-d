#!/usr/bin/env node

const { Command } = require('commander');
const express = require('express');
const chalk = require('chalk');
const Table = require('cli-table3');
const http = require('http');
const { insertLog, getAllLogs, DB_PATH } = require('./lib/database');

const program = new Command();

program
  .name('telemetry-tool')
  .description('Telemetry receiver daemon and degradation analysis CLI')
  .version('1.0.0');

// start-daemon command
program
  .command('start-daemon')
  .description('Start the telemetry receiver daemon')
  .option('-p, --port <port>', 'Port to listen on', '9090')
  .action((options) => {
    const port = parseInt(options.port, 10);
    const app = express();
    
    app.use(express.json());
    
    app.post('/ingest', (req, res) => {
      const payload = req.body;
      
      // Simple validation according to schema.json contract
      const errors = [];
      if (!payload.trace_id || typeof payload.trace_id !== 'string') {
        errors.push('trace_id must be a string');
      }
      if (!payload.service_name || typeof payload.service_name !== 'string') {
        errors.push('service_name must be a string');
      }
      if (!payload.endpoint || typeof payload.endpoint !== 'string') {
        errors.push('endpoint must be a string');
      }
      if (typeof payload.status_code !== 'number' || !Number.isInteger(payload.status_code)) {
        errors.push('status_code must be an integer');
      }
      if (typeof payload.latency_ms !== 'number') {
        errors.push('latency_ms must be a float/number');
      }
      if (!payload.timestamp || typeof payload.timestamp !== 'string') {
        errors.push('timestamp must be an ISO8601 string');
      }
      if (payload.error_payload !== undefined && payload.error_payload !== null && typeof payload.error_payload !== 'string') {
        errors.push('error_payload must be string or null');
      }
      
      if (errors.length > 0) {
        return res.status(400).json({ error: 'Schema validation failed', details: errors });
      }
      
      try {
        insertLog(payload);
        res.status(201).json({ success: true });
      } catch (err) {
        console.error(chalk.red(`[Error] Failed to insert log: ${err.message}`));
        res.status(500).json({ error: 'Database insertion failed', details: err.message });
      }
    });
    
    app.listen(port, '0.0.0.0', () => {
      console.log(chalk.green(`\n🚀 Telemetry Receiver Daemon started successfully!`));
      console.log(chalk.cyan(`   Listening on: `) + chalk.underline(`http://localhost:${port}`));
      console.log(chalk.cyan(`   Database file: `) + chalk.underline(DB_PATH));
      console.log(chalk.grey(`   Press Ctrl+C to terminate the daemon.\n`));
    });
  });

// analyze command
program
  .command('analyze')
  .description('Analyze telemetry logs for latency degradation and route errors')
  .option('--latency', 'Analyze endpoint latency (P95)')
  .option('--errors', 'Analyze route error rates')
  .option('-t, --threshold <ms>', 'Latency threshold in ms for flagging degradation', '200')
  .action((options) => {
    const runAll = !options.latency && !options.errors;
    const threshold = parseFloat(options.threshold);
    
    let logs;
    try {
      logs = getAllLogs();
    } catch (err) {
      console.error(chalk.red(`[Error] Could not read database at ${DB_PATH}. Has the daemon been run yet?`));
      process.exit(1);
    }
    
    if (logs.length === 0) {
      console.log(chalk.yellow(`\n⚠️ No telemetry logs found in database. Send some traffic to your services first!\n`));
      process.exit(0);
    }
    
    console.log(chalk.bold.blue(`\n=== Telemetry Production-Readiness Report ===`));
    console.log(chalk.gray(`Database path: ${DB_PATH}`));
    console.log(chalk.gray(`Total logs analyzed: ${logs.length}\n`));
    
    if (options.latency || runAll) {
      analyzeLatency(logs, threshold);
    }
    
    if (options.errors || runAll) {
      analyzeErrors(logs);
    }
  });

function analyzeLatency(logs, threshold) {
  // Group logs by endpoint
  const groups = {};
  logs.forEach(log => {
    if (!groups[log.endpoint]) {
      groups[log.endpoint] = [];
    }
    groups[log.endpoint].push(log.latency_ms);
  });
  
  const table = new Table({
    head: [
      chalk.bold.cyan('Endpoint'),
      chalk.bold.cyan('Requests'),
      chalk.bold.cyan('Avg Latency'),
      chalk.bold.cyan('P95 Latency'),
      chalk.bold.cyan('Status')
    ],
    colWidths: [35, 10, 15, 15, 12]
  });
  
  let degradedCount = 0;
  
  Object.keys(groups).forEach(endpoint => {
    const latencies = groups[endpoint].sort((a, b) => a - b);
    const count = latencies.length;
    const sum = latencies.reduce((a, b) => a + b, 0);
    const avg = sum / count;
    
    // P95 calculation
    const p95Idx = Math.ceil(count * 0.95) - 1;
    const p95 = latencies[p95Idx];
    
    const isDegraded = p95 > threshold;
    let statusText = chalk.green('✔ Healthy');
    let p95Text = `${p95.toFixed(2)}ms`;
    
    if (isDegraded) {
      statusText = chalk.red('✘ Degraded');
      p95Text = chalk.red.bold(`${p95.toFixed(2)}ms`);
      degradedCount++;
    } else if (p95 > threshold * 0.8) {
      statusText = chalk.yellow('⚠ Warning');
      p95Text = chalk.yellow(`${p95.toFixed(2)}ms`);
    }
    
    table.push([
      endpoint,
      count,
      `${avg.toFixed(2)}ms`,
      p95Text,
      statusText
    ]);
  });
  
  console.log(chalk.bold.underline(`Latency Analysis (Threshold: ${threshold}ms)`));
  console.log(table.toString());
  
  if (degradedCount > 0) {
    console.log(chalk.red(`\n🚨 Alert: ${degradedCount} endpoint(s) exceeded the ${threshold}ms P95 latency threshold.\n`));
  } else {
    console.log(chalk.green(`\n✔ All endpoints meet the performance budget.\n`));
  }
}

function analyzeErrors(logs) {
  // Filter logs with status_code >= 400
  const errorLogs = logs.filter(log => log.status_code >= 400);
  
  if (errorLogs.length === 0) {
    console.log(chalk.bold.underline(`Route Error Analysis`));
    console.log(chalk.green(`✔ Zero errors detected in the logs!\n`));
    return;
  }
  
  // Group errors by endpoint and status_code
  const errorGroups = {};
  errorLogs.forEach(log => {
    const key = `${log.endpoint}||${log.status_code}`;
    if (!errorGroups[key]) {
      errorGroups[key] = {
        endpoint: log.endpoint,
        status_code: log.status_code,
        count: 0,
        recent_error: null
      };
    }
    errorGroups[key].count++;
    if (log.error_payload) {
      errorGroups[key].recent_error = log.error_payload;
    }
  });
  
  // Sort groups by count descending
  const sortedErrors = Object.values(errorGroups).sort((a, b) => b.count - a.count);
  
  const table = new Table({
    head: [
      chalk.bold.magenta('Endpoint'),
      chalk.bold.magenta('Status Code'),
      chalk.bold.magenta('Error Count'),
      chalk.bold.magenta('Recent Error Payload')
    ],
    colWidths: [35, 13, 13, 35]
  });
  
  sortedErrors.forEach(err => {
    table.push([
      err.endpoint,
      chalk.red(err.status_code),
      err.count,
      err.recent_error ? (err.recent_error.length > 30 ? err.recent_error.slice(0, 30) + '...' : err.recent_error) : chalk.gray('None')
    ]);
  });
  
  console.log(chalk.bold.underline(`Route Error Analysis`));
  console.log(table.toString());
  console.log(chalk.red(`\n🚨 Fragility Alert: Check the most frequent errors listed above.\n`));
}

// proxy command
program
  .command('proxy')
  .description('Start a zero-code instrumentation reverse proxy sidecar')
  .option('-p, --port <port>', 'Port the proxy will listen on', '8080')
  .requiredOption('-t, --target <url>', 'Target server URL (e.g. http://127.0.0.1:3000)')
  .option('-d, --daemon <url>', 'Ingest daemon URL', 'http://127.0.0.1:9090/ingest')
  .option('-s, --service <name>', 'Service name to report', 'proxy-service')
  .action((options) => {
    createProxyServer({
      port: parseInt(options.port, 10),
      targetUrl: options.target,
      daemonUrl: options.daemon,
      serviceName: options.service
    });
  });

function createProxyServer({ port, targetUrl, daemonUrl, serviceName }) {
  const target = new URL(targetUrl);
  
  const server = http.createServer((req, res) => {
    const startTime = Date.now();
    const traceId = req.headers['x-trace-id'] || require('crypto').randomUUID();
    
    // Set trace ID on proxy response headers
    res.setHeader('x-trace-id', traceId);
    
    // Prepare options for the target request
    const options = {
      hostname: target.hostname,
      port: target.port || (target.protocol === 'https:' ? 443 : 80),
      path: req.url,
      method: req.method,
      headers: {
        ...req.headers,
        'x-trace-id': traceId // Forward trace ID to target
      }
    };
    
    // Create connection to target server
    const proxyReq = http.request(options, (proxyRes) => {
      // Set headers from target response to proxy response
      res.writeHead(proxyRes.statusCode, proxyRes.headers);
      
      // Pipe data from target response to client response
      proxyRes.pipe(res);
      
      // Listen for request finish to calculate latency and log
      res.on('finish', () => {
        const latencyMs = Date.now() - startTime;
        
        // In proxy mode, req.url contains query params, let's extract the path
        const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
        const endpoint = `${req.method} ${parsedUrl.pathname}`;
        
        const payload = {
          trace_id: traceId,
          service_name: serviceName,
          endpoint: endpoint,
          status_code: proxyRes.statusCode,
          latency_ms: parseFloat(latencyMs),
          timestamp: new Date().toISOString(),
          error_payload: proxyRes.statusCode >= 400 ? (proxyRes.statusMessage || `HTTP Error ${proxyRes.statusCode}`) : null
        };
        
        // Post log to daemon
        sendTelemetry(daemonUrl, payload);
      });
    });
    
    proxyReq.on('error', (err) => {
      console.error(chalk.red(`[Proxy Error] Failed to connect to target: ${err.message}`));
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Bad Gateway', details: `Failed to connect to target server at ${targetUrl}` }));
      
      // Log connection failure
      const latencyMs = Date.now() - startTime;
      const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const endpoint = `${req.method} ${parsedUrl.pathname}`;
      
      const payload = {
        trace_id: traceId,
        service_name: serviceName,
        endpoint: endpoint,
        status_code: 502,
        latency_ms: parseFloat(latencyMs),
        timestamp: new Date().toISOString(),
        error_payload: err.message
      };
      
      sendTelemetry(daemonUrl, payload);
    });
    
    // Pipe incoming request body to target request
    req.pipe(proxyReq);
  });
  
  server.listen(port, '0.0.0.0', () => {
    console.log(chalk.green(`\n📡 Telemetry Reverse Proxy started successfully!`));
    console.log(chalk.cyan(`   Listening on: `) + chalk.underline(`http://localhost:${port}`));
    console.log(chalk.cyan(`   Proxying to:  `) + chalk.underline(targetUrl));
    console.log(chalk.cyan(`   Ingest Daemon:`) + chalk.underline(daemonUrl));
    console.log(chalk.cyan(`   Service Name: `) + chalk.bold(serviceName));
    console.log(chalk.grey(`   Press Ctrl+C to terminate the proxy.\n`));
  });
}

function sendTelemetry(daemonUrl, payload) {
  // Use http.request to fire and forget so we don't need fetch or external dependency
  const url = new URL(daemonUrl);
  const data = JSON.stringify(payload);
  
  const options = {
    hostname: url.hostname,
    port: url.port,
    path: url.pathname,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(data)
    }
  };
  
  const req = http.request(options);
  req.on('error', () => {
    // Fail silently
  });
  req.write(data);
  req.end();
}

program.parse(process.argv);
