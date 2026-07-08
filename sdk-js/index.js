const crypto = require('crypto');

function telemetryMiddleware(options = {}) {
  const serviceName = options.serviceName || 'express-service';
  const daemonUrl = options.daemonUrl || 'http://127.0.0.1:9090/ingest';
  
  return (req, res, next) => {
    const startTime = Date.now();
    
    // Retrieve trace ID or generate a new one
    const traceId = req.headers['x-trace-id'] || crypto.randomUUID();
    
    // Expose trace ID on response headers for transparency
    res.setHeader('x-trace-id', traceId);
    
    res.on('finish', () => {
      const latencyMs = Date.now() - startTime;
      
      // Resolve path pattern if using router, e.g., "GET /users/:id" instead of "GET /users/123"
      const routePath = req.route ? req.route.path : req.path;
      const endpoint = `${req.method} ${routePath}`;
      
      const payload = {
        trace_id: traceId,
        service_name: serviceName,
        endpoint: endpoint,
        status_code: res.statusCode,
        latency_ms: parseFloat(latencyMs),
        timestamp: new Date().toISOString(),
        error_payload: res.statusCode >= 400 ? (res.statusMessage || `HTTP Error ${res.statusCode}`) : null
      };
      
      // Fire-and-forget payload send
      fetch(daemonUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      }).catch(() => {
        // Fail silently so daemon downtime does not impact the parent service
      });
    });
    
    next();
  };
}

module.exports = telemetryMiddleware;
