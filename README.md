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

You can run the telemetry daemon and CLI analyzer either as a **standalone native binary** or as a **Docker container** (ideal for containerized applications).

---

### Method A: Standalone Native Binary (.exe)

#### 1. Building the Executable
Compile the daemon and CLI into a single Windows executable:
```bash
node build-binary.js
```
The output is generated at `./dist/telemetry-tool.exe`.

#### 2. Running the Daemon
Start the receiver daemon on loopback port 9090:
```bash
./dist/telemetry-tool.exe start-daemon -p 9090
```

#### 3. Auditing with the CLI
Run performance regression analysis against the database:
```bash
# Run all audits (defaults to 200ms threshold)
./dist/telemetry-tool.exe analyze

# Run only P95 latency check with custom budget threshold
./dist/telemetry-tool.exe analyze --latency -t 150

# Run error group audits
./dist/telemetry-tool.exe analyze --errors
```

---

### Method B: Docker Container Environment

#### 1. Building the Docker Image
Build the container image using the included Dockerfile:
```bash
docker build -t telemetry-tool .
```

#### 2. Running the Daemon in Docker
Start the receiver daemon container. You should **mount your database file as a volume** so the database is saved directly on your host machine:
```bash
# On Windows (PowerShell)
docker run -d -p 9090:9090 -v ${PWD}/telemetry.db:/app/telemetry.db --name telemetry-daemon telemetry-tool start-daemon

# On Linux/macOS
docker run -d -p 9090:9090 -v $(pwd)/telemetry.db:/app/telemetry.db --name telemetry-daemon telemetry-tool start-daemon
```

#### 3. Auditing with the CLI in Docker
Run performance regression analysis inside a temporary container using your mounted local database:
```bash
# On Windows (PowerShell)
docker run --rm -v ${PWD}/telemetry.db:/app/telemetry.db telemetry-tool analyze

# On Linux/macOS
docker run --rm -v $(pwd)/telemetry.db:/app/telemetry.db telemetry-tool analyze --latency -t 150
```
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
