const express = require('express');
const telemetryMiddleware = require('../sdk-js');

const app = express();
const PORT = process.env.PORT || 3000;

// Register the telemetry SDK middleware
app.use(telemetryMiddleware({
  serviceName: 'express-test-service',
  daemonUrl: 'http://127.0.0.1:9090/ingest'
}));

// A fast route
app.get('/', (req, res) => {
  res.json({ message: 'Hello World!' });
});

// A route with route parameters (e.g. /users/:id)
app.get('/users/:id', (req, res) => {
  res.json({ userId: req.params.id, name: `User ${req.params.id}` });
});

// A slow route (> 200ms) to trigger latency warning
app.get('/slow', (req, res) => {
  setTimeout(() => {
    res.json({ message: 'This took some time' });
  }, 250);
});

// An error route to trigger error metrics
app.get('/error', (req, res) => {
  res.status(500).json({ error: 'Something went wrong' });
});

app.listen(PORT, () => {
  console.log(`Express mock server running on http://localhost:${PORT}`);
});
