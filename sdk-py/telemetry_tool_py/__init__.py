import time
import asyncio
import uuid
import httpx
from fastapi import Request, Response
from starlette.middleware.base import BaseHTTPMiddleware

# Strong reference to running tasks to prevent garbage collection mid-execution
_background_tasks = set()

class TelemetryMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, service_name: str = "fastapi-service", daemon_url: str = "http://127.0.0.1:9090/ingest"):
        super().__init__(app)
        self.service_name = service_name
        self.daemon_url = daemon_url

    async def dispatch(self, request: Request, call_next):
        start_time = time.time()
        
        # Track trace ID
        trace_id = request.headers.get("x-trace-id", str(uuid.uuid4()))
        request.state.trace_id = trace_id
        
        status_code = 500
        error_payload = None
        response = None
        
        try:
            response = await call_next(request)
            status_code = response.status_code
            response.headers["x-trace-id"] = trace_id
            return response
        except Exception as e:
            status_code = 500
            error_payload = str(e)
            raise e
        finally:
            latency_ms = (time.time() - start_time) * 1000.0
            
            # Resolve endpoint path template
            route_path = request.url.path
            route = request.scope.get("route")
            if route and hasattr(route, "path"):
                route_path = route.path
                
            endpoint = f"{request.method} {route_path}"
            
            payload = {
                "trace_id": trace_id,
                "service_name": self.service_name,
                "endpoint": endpoint,
                "status_code": status_code,
                "latency_ms": float(latency_ms),
                "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "error_payload": error_payload or (f"HTTP {status_code}" if status_code >= 400 else None)
            }
            
            # Fire-and-forget payload inside a background task with strong reference
            task = asyncio.create_task(self._send_telemetry(payload))
            _background_tasks.add(task)
            task.add_done_callback(_background_tasks.discard)

    async def _send_telemetry(self, payload):
        try:
            async with httpx.AsyncClient() as client:
                await client.post(self.daemon_url, json=payload, timeout=5.0)
        except Exception:
            pass
