# Telemetry Receiver Daemon and Performance Degradation CLI

A lightweight, developer-focused request observability framework designed to collect API metrics across heterogeneous runtime environments (Node.js and Python) and audit performance regression locally.

## Purpose

During local development and microservice testing, developers lack a unified, low-overhead solution to trace and analyze request performance across different software stacks. Setting up heavy cloud-native observation pipelines (like OpenTelemetry with Prometheus and Jaeger) introduces significant configuration overhead and resource consumption. 

This tool provides a lightweight, local-first alternative that normalization-ingests telemetry, persists metrics in an embedded relational database, and exposes a CLI tool to audit latency regression and endpoint fragility directly within development environments.

---

## System Architecture

The system is split into three main decoupled layers: the Ingest Plugs (SDKs), the Core Daemon, and the Degradation Analysis Engine.

```
┌─────────────────────────────────────────────────────────────┐
│                       Client Services                       │
│                                                             │
│   ┌───────────────────────────┐   ┌─────────────────────┐   │
│   │    Node.js Express App    │   │  Python FastAPI App │   │
│   │  (telemetry-tool-js SDK)  │   │ (telemetry-tool-py) │   │
│   └─────────────┬─────────────┘   └──────────┬──────────┘   │
└─────────────────┼────────────────────────────┼──────────────┘
                  │ (HTTP POST /ingest)        │ (HTTP POST /ingest)
                  │                            │
                  ▼                            ▼
┌─────────────────────────────────────────────────────────────┐
│                    Single Executable (SEA)                  │
│                                                             │
│                    ┌──────────────────────┐                 │
│                    │    Receiver Daemon   │                 │
│                    │ (Express API @ 9090) │                 │
│                    └──────────┬───────────┘                 │
│                               │                             │
│                               ▼                             │
│                    ┌──────────────────────┐                 │
│                    │   SQLite database    │                 │
│                    │    (telemetry.db)    │                 │
│                    └──────────▲───────────┘                 │
│                               │ (SQL Queries)               │
│                    ┌──────────┴───────────┐                 │
│                    │  Degradation CLI     │                 │
│                    │  (analyze command)   │                 │
│                    └──────────────────────┘                 │
└─────────────────────────────────────────────────────────────┘
```

### 1. Ingestion SDKs (The Plugs)
Hook directly into HTTP request lifecycles to extract tracing metadata, measure exact runtime latency, and forward metrics asynchronously to avoid blocking user APIs:
* **JavaScript SDK (`sdk-js/`)**: Express middleware that hooks into the response `finish` event to calculate response latency and sends a fire-and-forget HTTP POST request to the local daemon using Node's native `fetch` API.
* **Python SDK (`sdk-py/`)**: FastAPI middleware inheriting from `BaseHTTPMiddleware` that captures ASGI request contexts, tracks processing duration, and schedules a background non-blocking HTTP post using `httpx` and asyncio task preservation to prevent garbage collection mid-execution.

### 2. Core Daemon (The Receiver)
A local background process that exposes an HTTP API endpoint (`POST /ingest`) on `http://127.0.0.1:9090`. Incoming JSON payloads are parsed and validated against a strict data contract (`schema.json`). Valid logs are stored in a local SQLite file (`telemetry.db`) using Node's native `node:sqlite` connection driver.

### 3. Degradation Analysis Engine (The CLI)
Runs analytical queries against the SQLite database to identify regressions and performance regressions:
* **Latency Budget Audit (`--latency`)**: Groups requests by endpoint, calculates the 95th percentile (P95) latency, and highlights routes exceeding a defined threshold budget (e.g. >200ms).
* **Fragility Audit (`--errors`)**: Filters for server-side anomalies (status codes $\ge 400$), groups them by endpoint, and alerts the developer to the route's error count and most recent error stack payload.

---

## Data Contract

All telemetry inputs are strictly validated against the following schema:

```json
{
  "trace_id": "string (UUID to track a request across services)",
  "service_name": "string (e.g., 'auth-service', 'user-api')",
  "endpoint": "string (e.g., 'POST /login')",
  "status_code": "integer",
  "latency_ms": "float",
  "timestamp": "ISO8601 string",
  "error_payload": "string | null"
}
```

---

## Operating Instructions

### Building the Standalone Binary
To compile the combined receiver daemon and degradation CLI engine into a single executable binary, execute:
```bash
node build-binary.js
```
This script bundles all source dependencies via `esbuild` and injects them into a copy of the Node.js runtime environment using the native Node Single Executable Application (SEA) compiler and the `postject` library. The output is generated at `./dist/telemetry-tool.exe`.

### Running the Receiver Daemon
To start the receiver daemon on the default loopback port `9090`:
```bash
./dist/telemetry-tool.exe start-daemon
```
Options:
* `-p, --port <port>`: Port to listen on (default: `9090`).

### Running the Degradation Analyzer CLI
To run latency and fragility reports against the telemetry database:
```bash
# Run both latency budget and fragility audits (defaults to 200ms threshold)
./dist/telemetry-tool.exe analyze

# Audit latency P95 and set a custom performance budget threshold (e.g. 150ms)
./dist/telemetry-tool.exe analyze --latency -t 150

# Group and audit error distributions
./dist/telemetry-tool.exe analyze --errors
```

---

## Integration Guidelines

### Node.js / Express Integration
Install the library folder into your project and register the middleware:
```javascript
const express = require('express');
const telemetryMiddleware = require('./sdk-js');

const app = express();

app.use(telemetryMiddleware({
  serviceName: 'user-service',
  daemonUrl: 'http://127.0.0.1:9090/ingest'
}));
```

### Python / FastAPI Integration
Install the package folder and add the middleware class to your application:
```python
from fastapi import FastAPI
from telemetry_tool_py import TelemetryMiddleware

app = FastAPI()

app.add_middleware(
    TelemetryMiddleware,
    service_name="auth-service",
    daemon_url="http://127.0.0.1:9090/ingest"
)
```

---

## TL;DR: How to drop this into your existing codebase (Crude Guide)

If you have a messy, legacy codebase and don't want to rewrite your code, this tool is a simple drop-in. It takes about 2 minutes to set up and won't mess with your existing logic.

1. **Dump the folder in:** 
   Copy the `sdk-js` (for JS) or `sdk-py/telemetry_tool_py` (for Python) folder right into your project's root folder.

2. **Add a couple of lines at the top of your server setup:**
   * **For Express (Node)**: Find your main file (like `server.js` or `app.js`). Import the folder and load it as the first middleware:
     ```javascript
     const telemetry = require('./sdk-js');
     app.use(telemetry({ serviceName: 'my-old-express-app' }));
     ```
   * **For FastAPI (Python)**: Find where you initialize `app = FastAPI()`. Import the class and load it:
     ```python
     from telemetry_tool_py import TelemetryMiddleware
     app.add_middleware(TelemetryMiddleware, service_name="my-old-fastapi-app")
     ```

3. **Start the logging daemon:**
   Open a terminal and run:
   ```bash
   ./telemetry-tool.exe start-daemon
   ```

4. **Run your code and check performance:**
   Run your app locally like you always do (e.g. `npm run dev` or `python main.py`). Go click around your app or run your existing tests. Then, check the results in your terminal:
   ```bash
   ./telemetry-tool.exe analyze
   ```
   This will show you exactly what is running slow or breaking without you having to touch a single line of your actual legacy code.

---

### Alternative: The Ultimate Lazy Way (Zero Code Reverse Proxy)

If your project is a massive mess of files and you don't even know where the main server file is, or if you are using some other language like Java, Go, Ruby, Rust, or PHP, you don't need to add any middleware code at all!

You can run our **Reverse Proxy Sidecar** that stands in front of your server and sniffs the traffic automatically.

1. **Start the logging daemon** on port 9090:
   ```bash
   ./telemetry-tool.exe start-daemon
   ```

2. **Run your legacy app** normally on its standard port (for example, port `3000`).

3. **Start the sidecar proxy** on port `8080` pointing to your legacy app:
   ```bash
   ./telemetry-tool.exe proxy --port 8080 --target http://127.0.0.1:3000 --service my-legacy-service
   ```

4. **Send your test traffic to port 8080** instead of port 3000 (just click around your app at `http://localhost:8080` or run your test suites pointing there). The proxy will pass all traffic straight to your app, but will record the timings and send them to the daemon.

5. **Check the results:**
   ```bash
   ./telemetry-tool.exe analyze
   ```
